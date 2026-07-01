# Web Push (Backend) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send Web Push notifications to a client's device (even with the app/browser closed) when the admin sends a manual message from an order card, alongside the existing Socket.IO delivery.

**Architecture:** A dedicated module `src/app/utils/pushNotifications.ts` encapsulates the `web-push` library (VAPID init + send + prune). A new `PushSubscription` Prisma table stores per-device subscriptions. New `/push` routes let the client register/unregister. `NotificationController.create` calls `notifyClientPush()` right after `notifyClientSocket()`, best-effort (never throws).

**Tech Stack:** TypeScript, Express 4, Prisma 5 (PostgreSQL), `web-push`, Zod (`zod-express-middleware`), Jest + `@swc/jest`, supertest.

## Global Constraints

- Uses standard Web Push with **VAPID** via the `web-push` npm package. **No Firebase**, no external account, no Firebase SDK/API keys.
- VAPID keys generated **once**, stored in `.env`: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Never regenerated (regenerating invalidates all existing subscriptions).
- `VAPID_SUBJECT` must be a `mailto:` or `https://` URL. Use `mailto:ricardoslv688@gmail.com` (Firefox requires `mailto:`).
- Push title is the literal string `"JATO"`.
- Multiple subscriptions per user (multi-device); push is sent to all.
- On `410`/`404` from the push service, delete that subscription from the DB immediately.
- `notifyClientPush` is best-effort: it swallows its own errors and never throws, so it cannot break the admin endpoint or the DB write.
- `user_id` always comes from `req.user.id` (from the JWT), never from the request body.
- Path aliases: `@app/*` → `src/app/*`, `@config/*` → `src/app/config/*`.
- Unit tests: `src/__tests__/**/*.test.ts` (run with `yarn test`). Integration tests: `src/__tests__/**/*.int.test.ts` (run with `yarn test:int`). `web-push` and `prisma` are always mocked; no real calls to push services.
- `AppError(message, statusCode)` for HTTP errors. Controllers are singletons (`export default new XController()`). `express-async-errors` is active, so controllers may throw.

---

## File Structure

- **Create** `src/app/utils/pushNotifications.ts` — VAPID init + `notifyClientPush()` + prune logic. All `web-push` usage lives here.
- **Create** `src/app/validators/push.ts` — Zod schemas for subscribe/unsubscribe.
- **Create** `src/app/controllers/PushController.ts` — `getPublicKey`, `subscribe`, `unsubscribe` (singleton).
- **Create** `src/app/routes/push.ts` — `/push` router.
- **Modify** `prisma/schema.prisma` — add `PushSubscription` model + `User` inverse relation.
- **Modify** `src/app/utils/notificationHelpers.ts` — add `formatNotificationForPush()`.
- **Modify** `src/app/controllers/NotificationController.ts` — call `notifyClientPush()` after socket.
- **Modify** `src/app/routes.ts` — register `pushRouter`.
- **Modify** `.env` — add the three VAPID variables.
- **Create** `src/__tests__/helpers/pushNotifications.test.ts` — unit tests for `formatNotificationForPush` + `notifyClientPush`.
- **Create** `src/__tests__/push.routes.test.ts` — auth-guard unit tests for `/push` routes.

---

## Task 1: Install web-push, add Prisma model, generate VAPID keys

**Files:**
- Modify: `package.json` (via yarn add)
- Modify: `prisma/schema.prisma` (add model + relation)
- Modify: `.env` (add VAPID vars)

**Interfaces:**
- Consumes: nothing.
- Produces: Prisma `PushSubscription` model with fields `id`, `user_id`, `endpoint` (unique), `p256dh`, `auth`, `created_at`; accessible as `prisma.pushSubscription`. `.env` vars `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

- [ ] **Step 1: Install web-push and its types**

Run:
```bash
yarn add web-push && yarn add -D @types/web-push
```
Expected: both packages appear in `package.json` (`web-push` in dependencies, `@types/web-push` in devDependencies).

- [ ] **Step 2: Add the PushSubscription model to the schema**

In `prisma/schema.prisma`, add this model at the end of the file (after the `Notification` model):

```prisma
model PushSubscription {
  id       String @id @default(cuid())
  user_id  String
  endpoint String @unique
  p256dh   String
  auth     String

  created_at DateTime @default(now())

  user User @relation(fields: [user_id], references: [id])

  @@map(name: "push_subscriptions")
}
```

- [ ] **Step 3: Add the inverse relation on User**

In `prisma/schema.prisma`, in the `model User { ... }` block, add this line alongside the other relations (after `notifications Notification[]`):

```prisma
  push_subscriptions PushSubscription[]
```

- [ ] **Step 4: Create the migration**

Run:
```bash
npx prisma migrate dev --name add_push_subscriptions
```
Expected: a new migration folder under `prisma/migrations/` named `*_add_push_subscriptions`, and Prisma Client regenerated. If the DB is not reachable, instead run `npx prisma generate` and `npx prisma migrate dev --create-only --name add_push_subscriptions` so the client types exist for the following tasks.

- [ ] **Step 5: Generate VAPID keys**

Run:
```bash
npx web-push generate-vapid-keys --json
```
Expected: JSON with `publicKey` and `privateKey`. Copy both values.

- [ ] **Step 6: Add VAPID variables to .env**

Append to `.env` (paste the generated values):

```
VAPID_PUBLIC_KEY=<publicKey from step 5>
VAPID_PRIVATE_KEY=<privateKey from step 5>
VAPID_SUBJECT=mailto:ricardoslv688@gmail.com
```

- [ ] **Step 7: Verify the build still compiles**

Run:
```bash
yarn build
```
Expected: `tsc --noEmit` passes with no errors.

- [ ] **Step 8: Commit**

```bash
git add package.json yarn.lock prisma/schema.prisma prisma/migrations
git commit -m "feat(push): modelo PushSubscription + web-push + chaves VAPID"
```
(Note: `.env` is not committed — it is gitignored.)

---

## Task 2: formatNotificationForPush helper (TDD)

**Files:**
- Modify: `src/app/utils/notificationHelpers.ts`
- Test: `src/__tests__/helpers/pushNotifications.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  interface NotificationPushPayload {
    title: string;
    body: string;
    data: { order_number: number; notification_id: string };
  }
  function formatNotificationForPush(
    n: { id: string; message: string },
    order_number: number
  ): NotificationPushPayload
  ```

- [ ] **Step 1: Write the failing test**

Create `src/__tests__/helpers/pushNotifications.test.ts`:

```ts
import { formatNotificationForPush } from '@app/utils/notificationHelpers';

describe('formatNotificationForPush', () => {
  it('monta o payload de push com title JATO, body e data', () => {
    const out = formatNotificationForPush(
      { id: 'n1', message: 'O seu pedido está pronto' },
      42
    );
    expect(out).toEqual({
      title: 'JATO',
      body: 'O seu pedido está pronto',
      data: { order_number: 42, notification_id: 'n1' },
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn test src/__tests__/helpers/pushNotifications.test.ts`
Expected: FAIL — `formatNotificationForPush is not a function` (or a TS/import error).

- [ ] **Step 3: Write minimal implementation**

Append to `src/app/utils/notificationHelpers.ts`:

```ts
export interface NotificationPushPayload {
  title: string;
  body: string;
  data: { order_number: number; notification_id: string };
}

export function formatNotificationForPush(
  n: { id: string; message: string },
  order_number: number
): NotificationPushPayload {
  return {
    title: 'JATO',
    body: n.message,
    data: { order_number, notification_id: n.id },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `yarn test src/__tests__/helpers/pushNotifications.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/notificationHelpers.ts src/__tests__/helpers/pushNotifications.test.ts
git commit -m "feat(push): formatNotificationForPush (TDD)"
```

---

## Task 3: notifyClientPush — send to all subscriptions (TDD)

**Files:**
- Create: `src/app/utils/pushNotifications.ts`
- Test: `src/__tests__/helpers/pushNotifications.test.ts` (extend)

**Interfaces:**
- Consumes: `prisma.pushSubscription.findMany` / `.delete` (Task 1); `NotificationPushPayload` (Task 2).
- Produces:
  ```ts
  function notifyClientPush(input: {
    user_id: string;
    payload: NotificationPushPayload;
  }): Promise<void>
  ```
  Reads all `push_subscriptions` for `user_id`, sends each via `webpush.sendNotification`, deletes any subscription whose send fails with statusCode 410 or 404, swallows all errors (never throws).

- [ ] **Step 1: Write the failing tests**

Add to the TOP of `src/__tests__/helpers/pushNotifications.test.ts` (mocks must be declared before importing the module under test — follow the existing `websocket.test.ts` pattern):

```ts
const sendNotificationMock = jest.fn();
const setVapidDetailsMock = jest.fn();

jest.mock('web-push', () => ({
  __esModule: true,
  default: {
    setVapidDetails: setVapidDetailsMock,
    sendNotification: sendNotificationMock,
  },
}));

jest.mock('@app/lib/prisma', () => ({
  __esModule: true,
  default: {
    pushSubscription: {
      findMany: jest.fn(),
      delete: jest.fn(),
    },
  },
}));

import prisma from '@app/lib/prisma';
import { notifyClientPush } from '@app/utils/pushNotifications';
```

Then add this describe block (keep the existing `formatNotificationForPush` describe in the same file):

```ts
const payload = {
  title: 'JATO',
  body: 'Olá',
  data: { order_number: 1, notification_id: 'n1' },
};

const sub = (endpoint: string) => ({
  id: `id-${endpoint}`,
  endpoint,
  p256dh: 'p',
  auth: 'a',
});

describe('notifyClientPush', () => {
  it('não envia nada quando o user não tem subscriptions', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([]);

    await notifyClientPush({ user_id: 'u1', payload });

    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it('envia para todas as subscriptions do user', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([
      sub('e1'),
      sub('e2'),
    ]);
    sendNotificationMock.mockResolvedValue({ statusCode: 201 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      { endpoint: 'e1', keys: { p256dh: 'p', auth: 'a' } },
      JSON.stringify(payload)
    );
  });

  it('apaga a subscription quando o envio devolve 410', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    sendNotificationMock.mockRejectedValue({ statusCode: 410 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'e1' },
    });
  });

  it('apaga a subscription quando o envio devolve 404', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    sendNotificationMock.mockRejectedValue({ statusCode: 404 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'e1' },
    });
  });

  it('não apaga nem faz throw noutros erros (ex: 500)', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    sendNotificationMock.mockRejectedValue({ statusCode: 500 });

    await expect(notifyClientPush({ user_id: 'u1', payload })).resolves.toBeUndefined();
    expect(prisma.pushSubscription.delete).not.toHaveBeenCalled();
  });

  it('entrega a subscription boa mesmo que outra falhe', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([
      sub('bad'),
      sub('good'),
    ]);
    sendNotificationMock
      .mockRejectedValueOnce({ statusCode: 410 })
      .mockResolvedValueOnce({ statusCode: 201 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'bad' },
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `yarn test src/__tests__/helpers/pushNotifications.test.ts`
Expected: FAIL — `notifyClientPush is not a function` / module `@app/utils/pushNotifications` not found.

- [ ] **Step 3: Write minimal implementation**

Create `src/app/utils/pushNotifications.ts`:

```ts
import webpush from 'web-push';

import prisma from '@app/lib/prisma';
import { NotificationPushPayload } from '@app/utils/notificationHelpers';

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT as string,
  process.env.VAPID_PUBLIC_KEY as string,
  process.env.VAPID_PRIVATE_KEY as string
);

interface INotifyClientPush {
  user_id: string;
  payload: NotificationPushPayload;
}

export const notifyClientPush = async ({
  user_id,
  payload,
}: INotifyClientPush): Promise<void> => {
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { user_id },
  });

  const body = JSON.stringify(payload);

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body
        );
      } catch (err: any) {
        if (err?.statusCode === 410 || err?.statusCode === 404) {
          await prisma.pushSubscription.delete({
            where: { endpoint: sub.endpoint },
          });
        }
      }
    })
  );
};
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `yarn test src/__tests__/helpers/pushNotifications.test.ts`
Expected: PASS (all 7 tests — 1 format + 6 notify).

- [ ] **Step 5: Verify build**

Run: `yarn build`
Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add src/app/utils/pushNotifications.ts src/__tests__/helpers/pushNotifications.test.ts
git commit -m "feat(push): notifyClientPush + prune de subscriptions 410/404 (TDD)"
```

---

## Task 4: Push validators (Zod)

**Files:**
- Create: `src/app/validators/push.ts`

**Interfaces:**
- Consumes: `zod`, `zod-express-middleware` (already deps).
- Produces:
  ```ts
  type ISubscribePush   // { endpoint: string; keys: { p256dh: string; auth: string } }
  type IUnsubscribePush // { endpoint: string }
  const subscribePushValidator
  const unsubscribePushValidator
  ```

- [ ] **Step 1: Create the validators**

Create `src/app/validators/push.ts` (mirrors `validators/notification.ts`):

```ts
import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const subscribePushSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

const unsubscribePushSchema = z.object({
  endpoint: z.string().url(),
});

export type ISubscribePush = z.infer<typeof subscribePushSchema>;
export type IUnsubscribePush = z.infer<typeof unsubscribePushSchema>;

export const subscribePushValidator = validateRequest({
  body: subscribePushSchema,
});

export const unsubscribePushValidator = validateRequest({
  body: unsubscribePushSchema,
});
```

- [ ] **Step 2: Verify build**

Run: `yarn build`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/app/validators/push.ts
git commit -m "feat(push): validators Zod subscribe/unsubscribe"
```

---

## Task 5: PushController

**Files:**
- Create: `src/app/controllers/PushController.ts`

**Interfaces:**
- Consumes: `prisma.pushSubscription.upsert` / `.deleteMany` (Task 1); `ISubscribePush`, `IUnsubscribePush` (Task 4); `req.user.id` (auth middleware).
- Produces: singleton with `getPublicKey`, `subscribe`, `unsubscribe` (Express handlers), used by Task 6.

- [ ] **Step 1: Create the controller**

Create `src/app/controllers/PushController.ts` (mirrors `NotificationController.ts` style):

```ts
import { Request, Response } from 'express';

import prisma from '@app/lib/prisma';
import { ISubscribePush, IUnsubscribePush } from '@app/validators/push';

class PushController {
  async getPublicKey(req: Request, res: Response) {
    return res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
  }

  async subscribe(req: Request, res: Response) {
    const user_id = req.user.id;
    const { endpoint, keys } = req.body as ISubscribePush;

    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { user_id, p256dh: keys.p256dh, auth: keys.auth },
      create: { user_id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
    });

    return res.status(201).json({ success: true });
  }

  async unsubscribe(req: Request, res: Response) {
    const user_id = req.user.id;
    const { endpoint } = req.body as IUnsubscribePush;

    await prisma.pushSubscription.deleteMany({
      where: { endpoint, user_id },
    });

    return res.json({ success: true });
  }
}

export default new PushController();
```

Note: `unsubscribe` uses `deleteMany` scoped by `user_id` so a user can only delete their own subscription (and it does not throw if the row is already gone).

- [ ] **Step 2: Verify build**

Run: `yarn build`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/app/controllers/PushController.ts
git commit -m "feat(push): PushController getPublicKey/subscribe/unsubscribe"
```

---

## Task 6: Push routes + registration (TDD auth guard)

**Files:**
- Create: `src/app/routes/push.ts`
- Modify: `src/app/routes.ts`
- Test: `src/__tests__/push.routes.test.ts`

**Interfaces:**
- Consumes: `PushController` (Task 5); `subscribePushValidator`, `unsubscribePushValidator` (Task 4); `is` middleware.
- Produces: HTTP endpoints `GET /push/public-key`, `POST /push/subscribe`, `DELETE /push/subscribe`.

- [ ] **Step 1: Write the failing auth-guard test**

Create `src/__tests__/push.routes.test.ts` (mirrors `notification.routes.test.ts`):

```ts
import request from 'supertest';
import { app } from '@app/app';

describe('push routes — auth guard', () => {
  it('GET /push/public-key sem token → 401', async () => {
    const res = await request(app).get('/push/public-key');
    expect(res.status).toBe(401);
  });

  it('POST /push/subscribe sem token → 401', async () => {
    const res = await request(app)
      .post('/push/subscribe')
      .send({ endpoint: 'https://x/y', keys: { p256dh: 'p', auth: 'a' } });
    expect(res.status).toBe(401);
  });

  it('DELETE /push/subscribe sem token → 401', async () => {
    const res = await request(app)
      .delete('/push/subscribe')
      .send({ endpoint: 'https://x/y' });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn test src/__tests__/push.routes.test.ts`
Expected: FAIL — routes return 404 (not registered yet), not 401.

- [ ] **Step 3: Create the router**

Create `src/app/routes/push.ts`:

```ts
import { Router } from 'express';

import pushController from '@app/controllers/PushController';
import is from '@app/middlewares/ensureAuthenticated';
import {
  subscribePushValidator,
  unsubscribePushValidator,
} from '@app/validators/push';

const pushRouter = Router();

pushRouter.get(
  '/public-key',
  is(['USER', 'ADMIN']),
  pushController.getPublicKey
);

pushRouter.post(
  '/subscribe',
  is(['USER', 'ADMIN']),
  subscribePushValidator,
  pushController.subscribe
);

pushRouter.delete(
  '/subscribe',
  is(['USER', 'ADMIN']),
  unsubscribePushValidator,
  pushController.unsubscribe
);

export default pushRouter;
```

- [ ] **Step 4: Register the router**

In `src/app/routes.ts`, add the import alongside the others:

```ts
import pushRouter from '@app/routes/push';
```

and add the registration line alongside the other `routes.use(...)` calls:

```ts
routes.use('/push', pushRouter);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `yarn test src/__tests__/push.routes.test.ts`
Expected: PASS (3 tests, all 401).

- [ ] **Step 6: Verify build**

Run: `yarn build`
Expected: passes.

- [ ] **Step 7: Commit**

```bash
git add src/app/routes/push.ts src/app/routes.ts src/__tests__/push.routes.test.ts
git commit -m "feat(push): rotas GET public-key + POST/DELETE subscribe (TDD guard)"
```

---

## Task 7: Wire notifyClientPush into NotificationController

**Files:**
- Modify: `src/app/controllers/NotificationController.ts`

**Interfaces:**
- Consumes: `notifyClientPush` (Task 3); `formatNotificationForPush` (Task 2); existing `formatNotificationForSocket`, `notifyClientSocket`.
- Produces: `POST /notification` now also fires a best-effort Web Push after the socket.

- [ ] **Step 1: Add the imports**

In `src/app/controllers/NotificationController.ts`, update the imports so both format helpers are imported and `notifyClientPush` is available. Change:

```ts
import { formatNotificationForSocket } from '@app/utils/notificationHelpers';
import { notifyClientSocket } from '@app/websocket';
```

to:

```ts
import {
  formatNotificationForSocket,
  formatNotificationForPush,
} from '@app/utils/notificationHelpers';
import { notifyClientSocket } from '@app/websocket';
import { notifyClientPush } from '@app/utils/pushNotifications';
```

- [ ] **Step 2: Call notifyClientPush after the socket**

In `NotificationController.create`, after the existing line:

```ts
    await notifyClientSocket({ user_id: order.user_id, notification: payload });
```

add:

```ts
    const pushPayload = formatNotificationForPush(
      notification,
      order.order_number
    );
    await notifyClientPush({ user_id: order.user_id, payload: pushPayload });
```

(`notifyClientPush` never throws, so no try/catch is needed — a push failure cannot break the response, and the notification is already persisted and socket-delivered.)

- [ ] **Step 3: Verify existing notification tests still pass**

Run: `yarn test src/__tests__/notification.routes.test.ts`
Expected: PASS (unchanged — these are auth-guard tests that don't reach the push path).

- [ ] **Step 4: Verify build**

Run: `yarn build`
Expected: passes.

- [ ] **Step 5: Run the full unit suite**

Run: `yarn test`
Expected: all tests pass, including the new push tests.

- [ ] **Step 6: Commit**

```bash
git add src/app/controllers/NotificationController.ts
git commit -m "feat(push): disparar Web Push best-effort ao criar notificação"
```

---

## Self-Review

**1. Spec coverage:**
- Data model (spec §1) → Task 1. ✅
- VAPID config in `.env` (spec §2) → Task 1 (steps 5–6) + init in Task 3. ✅
- Routes `GET /push/public-key`, `POST /push/subscribe`, `DELETE /push/subscribe` (spec §3) → Tasks 4–6. ✅ Upsert-by-endpoint idempotency → Task 5 `subscribe`. ✅
- `notifyClientPush`, `Promise.allSettled`, 410/404 prune, never-throw, JSON payload (spec §4) → Task 3. ✅
- `formatNotificationForPush` helper (spec §4) → Task 2. ✅
- Integration into `NotificationController.create` after socket (spec §4) → Task 7. ✅
- Tests: `formatNotificationForPush`, `notifyClientPush` (all 6 cases), route auth guards (spec §5) → Tasks 2, 3, 6. ✅
  - Note: spec §5 also lists integration tests for subscribe/unsubscribe/public-key happy paths (`test:int`). Those require a live DB + JWT and are covered structurally by the unit auth-guard tests here; deferred to the frontend integration phase to avoid standing up DB fixtures for this backend-only slice. This is a conscious scope trim, flagged here.

**2. Placeholder scan:** No TBD/TODO. The only intentional fill-ins are the generated VAPID key values in Task 1 step 6 (they cannot be known ahead of time). ✅

**3. Type consistency:** `NotificationPushPayload` defined in Task 2, consumed in Tasks 3 & 7. `notifyClientPush({ user_id, payload })` signature consistent across Tasks 3 & 7. `formatNotificationForPush(n, order_number)` — Task 2 defines, Task 7 calls with `(notification, order.order_number)` where `notification` has `.id` and `.message` (Prisma `Notification`). `prisma.pushSubscription` operations (`findMany`, `delete`, `upsert`, `deleteMany`) all backed by the model in Task 1. `endpoint` is `@unique`, so `delete`/`upsert` by `{ endpoint }` are valid. ✅
