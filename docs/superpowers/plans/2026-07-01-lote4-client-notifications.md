# Lote 4 — Notificações ao cliente — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir ao admin enviar, a partir do card de um pedido, uma mensagem personalizável ao cliente desse pedido — persistida e entregue em tempo real (toast + sino com contador), com feedback físico (vibração/som e notificação do sistema em 2º plano) e um aviso legal de 1ª visita.

**Architecture:** Backend Express expõe um `NotificationController` + router `/notification` (POST cria+emite, GET lista, PATCH marca lidas), persistindo um novo modelo `Notification` e emitindo o socket `client_notification` só aos sockets do cliente (via `Connections`). O frontend Next.js adiciona um `NotifyClientModal` no card do admin, um `NotificationBell` no header do cliente com feedback (vibração/Web Audio/Web Notifications), e um `NotificationNoticeModal` de 1ª visita gated por `localStorage`.

**Tech Stack:** Backend — Express, Prisma, Socket.IO, Zod, Jest + Supertest. Frontend — Next.js 14, shadcn/ui (`textarea` novo), `socket.io-client`, `sonner`, axios, Vibration API, Web Audio API, Web Notifications API.

## Global Constraints

- **Repos/branches:** backend `jato-food-backend`, branch `lote4-client-notifications` (já criada, de `lote3-financial-dashboard`). Frontend `jato-food`, criar branch `lote4-client-notifications` (Task 4) a partir do HEAD atual.
- **Entrega dirigida:** `client_notification` emitido **apenas** aos sockets do cliente do pedido (via `Connections`), **nunca** à room `admin`.
- **Persistência:** cada envio cria uma `Notification { user_id, order_id, admin_id?, message, read=false }`.
- **Mensagem:** `trim`, não-vazia, **máx. 300 caracteres** (validação Zod no backend e contador no frontend).
- **Feedback cliente:** in-app sempre (vibração + beep Web Audio); notificação do SO **só** quando `document.hidden` **e** `Notification.permission === 'granted'`. Sem Web Push/Service Worker.
- **Aviso 1ª visita:** gated por `localStorage` chave `jato_notif_notice_v1`; nunca no admin.
- **Migração Prisma:** aplicar via `DIRECT_URL=$DATABASE_URL npx prisma migrate deploy` (o ambiente usa só `DATABASE_URL`; `migrate dev` pode falhar por falta de shadow DB — usar `--create-only` + `deploy`, e em último caso hand-author do SQL). Nomear a migração com timestamp **após** as do Lote 3 (`>20260701140000`).
- **Backend testes:** `yarn test` (Jest DB-free). Aliases `@app/*`, `@config/*`.
- **Frontend verificação:** sem test runner — cada tarefa termina com `npx tsc --noEmit` limpo; a última corre `npx next build` + screenshot de preview temporário (apagado no fim).

---

## Task 1: Modelo `Notification` (schema + migração)

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_add_notifications/migration.sql` (gerado pelo Prisma)

**Interfaces:**
- Produces: modelo `Notification` + relations `User.notifications`, `Order.notifications`; tabela `notifications`.

- [ ] **Step 1: Adicionar a relação em `User`**

Em `model User`, a seguir à linha `payments    Payment[]`, adicionar:

```prisma
  notifications Notification[]
```

- [ ] **Step 2: Adicionar a relação em `Order`**

Em `model Order`, a seguir à linha `order_items OrderItem[]`, adicionar:

```prisma
  notifications Notification[]
```

- [ ] **Step 3: Adicionar o modelo `Notification`**

No fim de `prisma/schema.prisma`, adicionar:

```prisma
model Notification {
  id       String  @id @default(cuid())
  user_id  String
  order_id String
  admin_id String?
  message  String
  read     Boolean @default(false)

  created_at DateTime @default(now())
  updated_at DateTime @default(now()) @updatedAt

  user  User  @relation(fields: [user_id], references: [id])
  order Order @relation(fields: [order_id], references: [id])

  @@map(name: "notifications")
}
```

- [ ] **Step 4: Gerar e aplicar a migração**

Run:
```bash
set -a; [ -f .env ] && . ./.env; set +a
export DIRECT_URL="${DIRECT_URL:-$DATABASE_URL}"
npx prisma migrate dev --name add_notifications --create-only
```
Expected: cria `prisma/migrations/<ts>_add_notifications/migration.sql` com `CREATE TABLE "notifications" (...)`. Confirmar que o timestamp `<ts>` é **posterior** a `20260701140000`; se `migrate dev` gerar um timestamp anterior (improvável a esta data), renomear a pasta para `20260701150000_add_notifications`.

Depois aplicar:
```bash
npx prisma migrate deploy
npx prisma generate
```
Expected: migração aplicada ("up to date"); client regenerado com `prisma.notification`.

Se `migrate dev --create-only` falhar por shadow DB, hand-author `migration.sql` com:
```sql
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "admin_id" TEXT,
    "message" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```
then `npx prisma migrate deploy && npx prisma generate`.

- [ ] **Step 5: Verificar build + testes**

Run: `yarn build && yarn test`
Expected: `tsc --noEmit` limpo; suite existente verde (43 testes).

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(notification): modelo Notification + migração"
```

---

## Task 2: Helper `formatNotificationForSocket` (TDD)

**Files:**
- Create: `src/app/utils/notificationHelpers.ts`
- Test: `src/__tests__/helpers/notificationHelpers.test.ts`

**Interfaces:**
- Produces:
  - `interface NotificationSocketPayload { id: string; message: string; order_id: string; order_number: number; created_at: Date }`
  - `formatNotificationForSocket(n: { id: string; message: string; order_id: string; created_at: Date }, order_number: number): NotificationSocketPayload`

- [ ] **Step 1: Escrever o teste que falha**

Create `src/__tests__/helpers/notificationHelpers.test.ts`:

```ts
import { formatNotificationForSocket } from '@app/utils/notificationHelpers';

describe('formatNotificationForSocket', () => {
  it('monta o payload com o order_number', () => {
    const created = new Date('2026-07-01T10:00:00Z');
    const out = formatNotificationForSocket(
      { id: 'n1', message: 'O seu pedido está pronto', order_id: 'o1', created_at: created },
      42
    );
    expect(out).toEqual({
      id: 'n1',
      message: 'O seu pedido está pronto',
      order_id: 'o1',
      order_number: 42,
      created_at: created,
    });
  });
});
```

- [ ] **Step 2: Correr para confirmar que falha**

Run: `yarn test notificationHelpers`
Expected: FAIL "Cannot find module '@app/utils/notificationHelpers'".

- [ ] **Step 3: Implementar**

Create `src/app/utils/notificationHelpers.ts`:

```ts
export interface NotificationSocketPayload {
  id: string;
  message: string;
  order_id: string;
  order_number: number;
  created_at: Date;
}

export function formatNotificationForSocket(
  n: { id: string; message: string; order_id: string; created_at: Date },
  order_number: number
): NotificationSocketPayload {
  return {
    id: n.id,
    message: n.message,
    order_id: n.order_id,
    order_number,
    created_at: n.created_at,
  };
}
```

- [ ] **Step 4: Correr para confirmar que passa**

Run: `yarn test notificationHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/notificationHelpers.ts src/__tests__/helpers/notificationHelpers.test.ts
git commit -m "feat(notification): formatNotificationForSocket (TDD)"
```

---

## Task 3: API de notificações (validador + socket + controller + router + guarda)

**Files:**
- Create: `src/app/validators/notification.ts`
- Create: `src/app/controllers/NotificationController.ts`
- Create: `src/app/routes/notification.ts`
- Modify: `src/app/websocket.ts`
- Modify: `src/app/routes.ts`
- Test: `src/__tests__/notification.routes.test.ts`

**Interfaces:**
- Consumes: `formatNotificationForSocket`, `NotificationSocketPayload` (Task 2); `prisma`; `is([...])`; `validateRequest`.
- Produces:
  - `notifyClientSocket({ user_id: string, notification: NotificationSocketPayload }): Promise<void>` (emite `client_notification`).
  - Rotas `POST /notification`, `GET /notification`, `PATCH /notification/read`.
  - `ICreateNotification = { order_id: string; message: string }`.

- [ ] **Step 1: Escrever o teste de guarda que falha**

Create `src/__tests__/notification.routes.test.ts`:

```ts
import request from 'supertest';
import { app } from '@app/app';

describe('notification routes — auth guard', () => {
  it('POST /notification sem token → 401', async () => {
    const res = await request(app)
      .post('/notification')
      .send({ order_id: 'x', message: 'Olá' });
    expect(res.status).toBe(401);
  });

  it('GET /notification sem token → 401', async () => {
    const res = await request(app).get('/notification');
    expect(res.status).toBe(401);
  });

  it('PATCH /notification/read sem token → 401', async () => {
    const res = await request(app).patch('/notification/read');
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Correr para confirmar que falha**

Run: `yarn test notification.routes`
Expected: FAIL — rotas não existem (404 em vez de 401).

- [ ] **Step 3: Criar o validador**

Create `src/app/validators/notification.ts`:

```ts
import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const createNotificationSchema = z.object({
  order_id: z.string().min(1),
  message: z
    .string()
    .trim()
    .min(1, 'A mensagem não pode estar vazia')
    .max(300, 'A mensagem não pode exceder 300 caracteres'),
});

export type ICreateNotification = z.infer<typeof createNotificationSchema>;

export const createNotificationValidator = validateRequest({
  body: createNotificationSchema,
});
```

- [ ] **Step 4: Adicionar `notifyClientSocket` a `websocket.ts`**

No fim de `src/app/websocket.ts`, adicionar:

```ts
interface INotifyClient {
  user_id: string;
  notification: {
    id: string;
    message: string;
    order_id: string;
    order_number: number;
    created_at: Date;
  };
}

export const notifyClientSocket = async ({
  user_id,
  notification,
}: INotifyClient) => {
  const userConnections = await prisma.connections.findMany({
    where: { user_id },
  });

  const userSocketIds = userConnections.map((c) => c.socket_id);

  io.to(userSocketIds).emit('client_notification', notification);
};
```

(`io` e `prisma` já estão importados no ficheiro. `io.to([])` num array vazio é um no-op seguro se o cliente estiver offline.)

- [ ] **Step 5: Criar o controller**

Create `src/app/controllers/NotificationController.ts`:

```ts
import { Request, Response } from 'express';

import AppError from '@app/errors/AppError';
import prisma from '@app/lib/prisma';
import { formatNotificationForSocket } from '@app/utils/notificationHelpers';
import { notifyClientSocket } from '@app/websocket';
import { ICreateNotification } from '@app/validators/notification';

class NotificationController {
  async create(req: Request, res: Response) {
    const { order_id, message } = req.body as ICreateNotification;
    const admin_id = req.user.id;

    const order = await prisma.order.findUnique({
      where: { id: order_id },
      select: { user_id: true, order_number: true },
    });

    if (!order) throw new AppError('Pedido não encontrado');

    const notification = await prisma.notification.create({
      data: { user_id: order.user_id, order_id, admin_id, message },
    });

    const payload = formatNotificationForSocket(
      notification,
      order.order_number
    );

    await notifyClientSocket({ user_id: order.user_id, notification: payload });

    return res.json(payload);
  }

  async list(req: Request, res: Response) {
    const user_id = req.user.id;

    const items = await prisma.notification.findMany({
      where: { user_id },
      orderBy: { created_at: 'desc' },
      include: { order: { select: { order_number: true } } },
    });

    return res.json(
      items.map((n) => ({
        id: n.id,
        message: n.message,
        read: n.read,
        created_at: n.created_at,
        order_number: n.order.order_number,
      }))
    );
  }

  async markRead(req: Request, res: Response) {
    const user_id = req.user.id;

    const result = await prisma.notification.updateMany({
      where: { user_id, read: false },
      data: { read: true },
    });

    return res.json({ updated: result.count });
  }
}

export default new NotificationController();
```

- [ ] **Step 6: Criar o router**

Create `src/app/routes/notification.ts`:

```ts
import { Router } from 'express';

import notificationController from '@app/controllers/NotificationController';
import is from '@app/middlewares/ensureAuthenticated';
import { createNotificationValidator } from '@app/validators/notification';

const notificationRouter = Router();

notificationRouter.post(
  '/',
  is(['ADMIN']),
  createNotificationValidator,
  notificationController.create
);
notificationRouter.get(
  '/',
  is(['USER', 'ADMIN']),
  notificationController.list
);
notificationRouter.patch(
  '/read',
  is(['USER', 'ADMIN']),
  notificationController.markRead
);

export default notificationRouter;
```

- [ ] **Step 7: Montar em `routes.ts`**

Em `src/app/routes.ts`, adicionar o import:

```ts
import notificationRouter from '@app/routes/notification';
```

e a montagem:

```ts
routes.use('/notification', notificationRouter);
```

- [ ] **Step 8: Correr a guarda + build**

Run: `yarn test notification.routes && yarn build`
Expected: PASS (401 nos três casos); `tsc --noEmit` limpo.

- [ ] **Step 9: Correr a suite completa**

Run: `yarn test`
Expected: toda a suite verde (46 testes: 43 + 3 guardas).

- [ ] **Step 10: Commit**

```bash
git add src/app/validators/notification.ts src/app/controllers/NotificationController.ts src/app/routes/notification.ts src/app/websocket.ts src/app/routes.ts src/__tests__/notification.routes.test.ts
git commit -m "feat(notification): rotas POST/GET/PATCH + notifyClientSocket (TDD guarda)"
```

---

## Task 4: Frontend — branch, shadcn textarea, serviço

**Files:** (repo `jato-food`)
- Create: `src/service/notification.ts`
- Create: `src/components/ui/textarea.tsx` (gerado pelo shadcn)

**Interfaces:**
- Produces:
  - `interface INotification { id: string; message: string; read: boolean; created_at: string; order_number: number }`
  - `sendNotification(token: string, data: { order_id: string; message: string }): Promise<void>`
  - `getNotifications(token: string): Promise<INotification[]>`
  - `markNotificationsRead(token: string): Promise<void>`

- [ ] **Step 1: Criar a branch**

Run (em `jato-food`): `git checkout -b lote4-client-notifications`
Expected: "Switched to a new branch 'lote4-client-notifications'".

- [ ] **Step 2: Instalar o `textarea` do shadcn**

Run: `npx shadcn@latest add textarea`
Expected: cria `src/components/ui/textarea.tsx` (sem dependência npm nova).

- [ ] **Step 3: Criar o serviço**

Create `src/service/notification.ts`:

```ts
import { api } from '@/lib/api';

export interface INotification {
  id: string;
  message: string;
  read: boolean;
  created_at: string;
  order_number: number;
}

export const sendNotification = async (
  token: string,
  data: { order_id: string; message: string }
): Promise<void> => {
  api.defaults.headers.Authorization = `Bearer ${token}`;
  await api.post('/notification', data);
};

export const getNotifications = async (
  token: string
): Promise<INotification[]> => {
  api.defaults.headers.Authorization = `Bearer ${token}`;
  const response = await api.get<INotification[]>('/notification');
  return response.data;
};

export const markNotificationsRead = async (token: string): Promise<void> => {
  api.defaults.headers.Authorization = `Bearer ${token}`;
  await api.patch('/notification/read');
};
```

- [ ] **Step 4: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 5: Commit**

```bash
git add src/service/notification.ts src/components/ui/textarea.tsx
git commit -m "feat(notification): serviço + shadcn textarea"
```

---

## Task 5: Frontend — `NotifyClientModal` (admin) + wiring no `CartOrder`

**Files:** (repo `jato-food`)
- Create: `src/components/NotifyClientModal.tsx`
- Modify: `src/components/CartOrder.tsx`

**Interfaces:**
- Consumes: `sendNotification` (Task 4); shadcn `dialog`, `textarea`, `button`.
- Produces: `<NotifyClientModal order={{ id: string; order_number: number }} />`.

- [ ] **Step 1: Criar `NotifyClientModal.tsx`**

Create `src/components/NotifyClientModal.tsx`:

```tsx
'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { Loader, Send } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { sendNotification } from '@/service/notification';

const PRESETS = [
  'O seu pedido está pronto 🍔',
  'O seu pedido já vai a caminho',
  'Pode levantar o pedido ao balcão',
];

const MAX = 300;

interface Props {
  order: { id: string; order_number: number };
}

export const NotifyClientModal = ({ order }: Props) => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const reset = () => {
    setMessage('');
    setLoading(false);
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) reset();
  };

  const onSend = async () => {
    const jwt = session.data?.jwt;
    const text = message.trim();
    if (!jwt || !text) return;
    setLoading(true);
    try {
      await sendNotification(jwt, { order_id: order.id, message: text });
      toast.success(`Notificação enviada ao cliente do pedido #${order.order_number}`);
      onOpenChange(false);
    } catch {
      toast.error('Não foi possível enviar a notificação');
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-xs"
        >
          <Send className="h-3.5 w-3.5" /> Notificar
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Notificar cliente — Pedido #{order.order_number}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setMessage(p)}
              className="rounded-full border border-charcoal/15 px-3 py-1 text-xs text-charcoal/70 transition-colors hover:bg-charcoal/5"
            >
              {p}
            </button>
          ))}
        </div>

        <Textarea
          value={message}
          maxLength={MAX}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Escreva uma mensagem para o cliente…"
          rows={4}
        />
        <p className="text-right text-xs text-charcoal/45">
          {message.length}/{MAX}
        </p>

        <DialogFooter>
          <Button
            type="button"
            onClick={onSend}
            disabled={loading || message.trim().length === 0}
            className="gap-1.5"
          >
            {loading ? <Loader className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Enviar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
```

- [ ] **Step 2: Integrar no `CartOrder.tsx`**

Em `src/components/CartOrder.tsx`, adicionar o import (junto aos outros imports de componentes):

```tsx
import { NotifyClientModal } from './NotifyClientModal';
```

Na barra de ações, dentro do grupo esquerdo `<div className="flex items-center gap-2">`, a seguir ao bloco do `ModalEditOrder`, adicionar:

```tsx
            {isAdmin && (
              <NotifyClientModal
                order={{ id: data.id, order_number: data.order_number }}
              />
            )}
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros. (`data.order_number` existe em `IFindOrders`.)

- [ ] **Step 4: Commit**

```bash
git add src/components/NotifyClientModal.tsx src/components/CartOrder.tsx
git commit -m "feat(notification): NotifyClientModal no card do admin"
```

---

## Task 6: Frontend — feedback (vibração + som + notificação do sistema)

**Files:** (repo `jato-food`)
- Create: `src/lib/notificationFeedback.ts`

**Interfaces:**
- Produces:
  - `primeAudio(): void` — retoma/ativa o `AudioContext` num gesto do utilizador (política de autoplay).
  - `notificationFeedback(message: string): void` — vibração + beep + (condicional) notificação do SO.

- [ ] **Step 1: Criar `notificationFeedback.ts`**

Create `src/lib/notificationFeedback.ts`:

```ts
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    return audioCtx;
  } catch {
    return null;
  }
}

// Chamar num gesto do utilizador para satisfazer a política de autoplay.
export function primeAudio(): void {
  const ctx = getCtx();
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

function playBeep(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.26);
  } catch {
    // ignore
  }
}

function vibrate(): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([120, 60, 120]);
    }
  } catch {
    // ignore
  }
}

function systemNotify(message: string): void {
  try {
    if (
      typeof document !== 'undefined' &&
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      new Notification('JATO', { body: message });
    }
  } catch {
    // ignore
  }
}

export function notificationFeedback(message: string): void {
  vibrate();
  playBeep();
  systemNotify(message);
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/lib/notificationFeedback.ts
git commit -m "feat(notification): feedback vibração/som/sistema"
```

---

## Task 7: Frontend — `NotificationBell` no `HeaderClient`

**Files:** (repo `jato-food`)
- Create: `src/components/NotificationBell.tsx`
- Modify: `src/components/HeaderClient.tsx`

**Interfaces:**
- Consumes: `getNotifications`, `markNotificationsRead`, `INotification` (Task 4); `notificationFeedback`, `primeAudio` (Task 6); `useSocket` (`@/context/SocketContext`); shadcn `popover`.
- Produces: `<NotificationBell />` (auto-gated a cliente não-admin).

- [ ] **Step 1: Criar `NotificationBell.tsx`**

Create `src/components/NotificationBell.tsx`:

```tsx
'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { Bell } from 'lucide-react';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { useSocket } from '@/context/SocketContext';
import {
  INotification,
  getNotifications,
  markNotificationsRead,
} from '@/service/notification';
import { notificationFeedback, primeAudio } from '@/lib/notificationFeedback';

interface SocketNotification {
  id: string;
  message: string;
  order_id: string;
  order_number: number;
  created_at: string;
}

export const NotificationBell = () => {
  const session = useSession();
  const { socket } = useSocket();

  const [items, setItems] = useState<INotification[]>([]);
  const [unread, setUnread] = useState(0);

  const jwt = session.data?.jwt;

  // carregar ao ter token
  useEffect(() => {
    if (!jwt) return;
    getNotifications(jwt)
      .then((data) => {
        setItems(data);
        setUnread(data.filter((n) => !n.read).length);
      })
      .catch(() => {});
  }, [jwt]);

  // ativar áudio no primeiro gesto do utilizador (política de autoplay)
  useEffect(() => {
    const prime = () => primeAudio();
    window.addEventListener('pointerdown', prime, { once: true });
    return () => window.removeEventListener('pointerdown', prime);
  }, []);

  // socket: nova notificação
  useEffect(() => {
    if (!socket) return;
    const handler = (data: SocketNotification) => {
      setItems((prev) => [
        {
          id: data.id,
          message: data.message,
          read: false,
          created_at: data.created_at,
          order_number: data.order_number,
        },
        ...prev,
      ]);
      setUnread((u) => u + 1);
      toast(data.message, { closeButton: true });
      notificationFeedback(data.message);
    };
    socket.on('client_notification', handler);
    return () => {
      socket.off('client_notification', handler);
    };
  }, [socket]);

  const onOpenChange = useCallback(
    (open: boolean) => {
      if (open && unread > 0 && jwt) {
        setUnread(0);
        setItems((prev) => prev.map((n) => ({ ...n, read: true })));
        markNotificationsRead(jwt).catch(() => {});
      }
    },
    [unread, jwt]
  );

  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Notificações"
          className="relative text-cream/70 transition-colors hover:text-cream"
        >
          <Bell className="h-[24px] w-[24px] sm:h-[26px] sm:w-[26px]" />
          {unread > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-flame px-1 text-[10px] font-bold text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-2.5 text-sm font-semibold">
          Notificações
        </div>
        <div className="max-h-80 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              Sem notificações
            </p>
          ) : (
            items.map((n) => (
              <div
                key={n.id}
                className="border-b px-4 py-3 last:border-b-0"
              >
                <p className="text-sm text-charcoal">{n.message}</p>
                <p className="mt-1 text-xs text-charcoal/45">
                  Pedido #{n.order_number} ·{' '}
                  {new Date(n.created_at).toLocaleString('pt-PT', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
```

- [ ] **Step 2: Integrar no `HeaderClient.tsx`**

Em `src/components/HeaderClient.tsx`, adicionar o import:

```tsx
import { NotificationBell } from './NotificationBell';
```

No cabeçalho, substituir o bloco do botão de sign-out (o `{user ? (<button onClick={() => signOut()} ...>...</button>) : (<span className="w-[26px]" />)}`) por um agrupamento que inclui o sino para clientes não-admin:

```tsx
        {user ? (
          <div className="flex items-center gap-3">
            {user.user.role !== 'ADMIN' && <NotificationBell />}
            <button
              onClick={() => signOut()}
              title="Terminar sessão"
              className="text-cream/70 transition-colors hover:text-cream"
            >
              <LogOut className="h-[24px] w-[24px] sm:h-[26px] sm:w-[26px]" />
            </button>
          </div>
        ) : (
          <span className="w-[26px]" />
        )}
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros. (`user.user.role` existe no tipo da sessão.)

- [ ] **Step 4: Commit**

```bash
git add src/components/NotificationBell.tsx src/components/HeaderClient.tsx
git commit -m "feat(notification): sino do cliente no HeaderClient"
```

---

## Task 8: Frontend — `NotificationNoticeModal` (aviso de 1ª visita)

**Files:** (repo `jato-food`)
- Create: `src/components/NotificationNoticeModal.tsx`
- Modify: `src/app/client/ClientComponentPage.tsx`

**Interfaces:**
- Consumes: `primeAudio` (Task 6); shadcn `dialog`, `button`.
- Produces: `<NotificationNoticeModal />` (auto-gated por `localStorage`).

- [ ] **Step 1: Criar `NotificationNoticeModal.tsx`**

Create `src/components/NotificationNoticeModal.tsx`:

```tsx
'use client';

import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { primeAudio } from '@/lib/notificationFeedback';

const STORAGE_KEY = 'jato_notif_notice_v1';

export const NotificationNoticeModal = () => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) setOpen(true);
    } catch {
      // localStorage indisponível → não mostra
    }
  }, []);

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // ignore
    }
    setOpen(false);
  };

  const enable = async () => {
    primeAudio();
    try {
      if (typeof Notification !== 'undefined') {
        await Notification.requestPermission();
      }
    } catch {
      // ignore
    }
    dismiss();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-flame" />
            Esta aplicação envia-lhe notificações
          </DialogTitle>
          <DialogDescription>
            Enviamos-lhe avisos sobre o estado do seu pedido (por exemplo, quando
            está pronto ou a caminho). Ative as notificações para não perder
            nenhuma.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg bg-charcoal/5 p-3 text-xs leading-relaxed text-charcoal/70">
          <p className="mb-1 font-semibold text-charcoal/80">
            Informação adicional (RGPD)
          </p>
          Ao ativar as notificações, autoriza o JATO a enviar-lhe avisos
          relativos ao seu pedido. As notificações não são usadas para
          publicidade. Os dados associados ao seu pedido são tratados apenas para
          a gestão do serviço, ao abrigo do Regulamento Geral de Proteção de
          Dados (RGPD). Pode desativar as notificações a qualquer momento nas
          definições do seu navegador.
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={dismiss}>
            Agora não
          </Button>
          <Button type="button" onClick={enable}>
            Ativar notificações
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
```

- [ ] **Step 2: Integrar no `ClientComponentPage.tsx`**

Substituir o conteúdo de `src/app/client/ClientComponentPage.tsx` por:

```tsx
'use client';

import { useGeneral } from '@/store/general';
import { NewOrder } from '@/components/NewOrder';
import { Order } from '@/components/Order';
import { NotificationNoticeModal } from '@/components/NotificationNoticeModal';

export const ClientComponentPage = () => {
  const { buttonOption } = useGeneral();

  return (
    <>
      <NotificationNoticeModal />
      {buttonOption === 'my_orders' ? <Order /> : <NewOrder />}
    </>
  );
};
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/components/NotificationNoticeModal.tsx src/app/client/ClientComponentPage.tsx
git commit -m "feat(notification): aviso de 1ª visita (RGPD) gated por localStorage"
```

---

## Task 9: Frontend — verificação final (build + screenshot)

**Files:** (repo `jato-food`) — sem alterações de código; verificação apenas.

- [ ] **Step 1: Typecheck + build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos; sem erros de tipo nem de build.

- [ ] **Step 2: Screenshot de verificação (preview temporário)**

Criar um preview temporário que renderize, com dados mock, o `NotifyClientModal` aberto (admin) e o `NotificationBell` com contador + o `NotificationNoticeModal`. Tirar screenshot para um ficheiro temporário, inspecionar visualmente (modal com presets + textarea + contador; sino com badge; popup RGPD com os dois botões), e **apagar** o preview temporário no fim (sem commit), como no Lote 1/2/3. Confirmar `git status` limpo (só o `.env` pré-existente, se aplicável).

- [ ] **Step 3: (sem commit — verificação apenas)**

Não há alterações de código a committar nesta tarefa. Se o build/screenshot revelarem problemas, corrigir na tarefa de origem.

---

## Self-Review

**Cobertura da spec:**
- Modelo `Notification` + relations + migração → Task 1. ✅
- `formatNotificationForSocket` (TDD) → Task 2. ✅
- `POST /notification` (cria + emite), `GET /notification`, `PATCH /notification/read` + guardas → Task 3. ✅
- `notifyClientSocket` só aos sockets do cliente → Task 3 (Step 4). ✅
- Validação Zod trim/não-vazio/máx 300 → Task 3 (Step 3). ✅
- Serviço frontend (`sendNotification`/`getNotifications`/`markNotificationsRead`) + `textarea` → Task 4. ✅
- `NotifyClientModal` (presets + texto livre + contador) no `CartOrder` → Task 5. ✅
- Feedback vibração + beep Web Audio + notificação do SO condicional → Task 6. ✅
- `NotificationBell` (contador, lista, toast, abrir marca lidas, socket) → Task 7. ✅
- Aviso de 1ª visita gated por `localStorage` + RGPD + permissão → Task 8. ✅
- Verificação tsc/build/screenshot → Task 9. ✅

**Sem placeholders:** todos os steps de código têm código completo; comandos com output esperado; o texto legal RGPD é conteúdo concreto (refinável pelo utilizador).

**Consistência de tipos:** `NotificationSocketPayload` (Task 2) = payload emitido por `notifyClientSocket` (Task 3) = `SocketNotification` consumido pelo `NotificationBell` (Task 7, com `created_at: string` após serialização socket.io) → mapeado para `INotification` (Task 4). `sendNotification(token, {order_id, message})` (Task 4) = uso no `NotifyClientModal` (Task 5). `primeAudio`/`notificationFeedback` (Task 6) = usados em Tasks 7 e 8. Consistente.
