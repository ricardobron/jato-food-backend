# Lote 1 — Gestão de pedidos no admin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar ao admin a capacidade de criar pedidos manualmente, editar os itens de pedidos não-pagos, mudar o estado por select (incl. Paid), e ver o telemóvel mascarado de quem fez o pedido — tudo sincronizado em tempo real para cliente e admin.

**Architecture:** Backend Express + Prisma + Socket.IO: novos endpoints REST no `OrderController` que escrevem na DB e emitem os eventos socket existentes (`order_created`/`order_updated`). Lógica partilhada (montagem de itens + total, formatação para socket, máscara de telemóvel) extraída para helpers. Frontend Next.js + shadcn/ui: novos componentes (modal criar, modal editar, select de estado, popover de detalhes) só visíveis para ADMIN, integrados no card de pedido já rebrandizado.

**Tech Stack:** TypeScript, Express 4, Prisma 5 (PostgreSQL), Socket.IO 4, Zod, Jest + @swc/jest + Supertest (backend, novo); Next.js 14, React, shadcn/ui, axios, zustand (frontend).

## Global Constraints

- **Backend route base:** `/order` (montado em `routes.ts` como `routes.use('/order', orderRouter)`). NÃO `/orders`.
- **Auth middleware:** `is([...roles])` de `@app/middlewares/ensureAuthenticated` já carrega o user e valida role. Usar `is(['ADMIN'])` para endpoints só-admin. NÃO criar `ensureAdmin` novo.
- **Sem alterações de schema Prisma.**
- **Telemóvel:** DB guarda inteiro; resposta HTTP e payload socket enviam mascarado (2 primeiros + 3 últimos dígitos, resto `•`). Máscara aplicada **no backend**.
- **Total correto:** `Σ price * quantity` (o código atual tem bug `price + quantity` — corrigir ao extrair helper).
- **Edição de itens:** bloqueada se `order.status === 'Paid'` → `AppError('Não é possível editar um pedido pago')`.
- **Sincronização:** toda a escrita emite evento socket existente para `['admin', ...userSocketIds]`.
- **Path aliases backend:** `@app/*` → `src/app/*`, `@config/*` → `src/app/config/*`.
- **Validação:** Zod via `validateRequest` de `zod-express-middleware` (padrão de `validators/`). Telemóvel pt-PT como em `authClient`.
- **Frontend acesso:** controlos novos só renderizam quando `session.data?.user.role === 'ADMIN'`.
- **Frontend verificação:** `npx tsc --noEmit` + `npx next build` limpos; screenshots via headless chrome num preview route temporário (apagar no fim).
- **Commits frequentes**, um por tarefa concluída.

---

## File structure

**Backend (`jato-food-backend`):**
- Create: `src/app/utils/orderHelpers.ts` — `maskPhone`, `buildOrderItemsData`, `formatOrderForSocket`, `formatOrderForResponse`.
- Create: `src/app/validators/order.ts` — schemas Zod (criar admin, editar itens, mudar estado).
- Modify: `src/app/controllers/OrderController.ts` — refactor `create`/`update`/`find` para usar helpers; novos `createByAdmin`, `updateItems`, `updateStatus`.
- Modify: `src/app/websocket.ts` — `ICreatedOrderSocket` ganha `phone_number: string`.
- Modify: `src/app/routes/order.ts` — novas rotas.
- Modify: `src/app/app.ts` — exportar `app` separado do bootstrap `listen()`.
- Create (test infra): `jest.config.js`, `.swcrc` (se necessário), `src/__tests__/helpers/orderHelpers.test.ts`, `src/__tests__/order.routes.test.ts`.

**Frontend (`jato-food`):**
- Modify: `src/service/order.ts` — `createOrderAdmin`, `updateOrderItems`, `updateOrderStatus`; `IFindOrders` ganha `phone_number`.
- Create: `src/components/OrderCustomerPopover.tsx`, `src/components/OrderStatusSelect.tsx`, `src/components/ModalCreateOrder.tsx`, `src/components/ModalEditOrder.tsx`, `src/components/OrderProductPicker.tsx` (seletor de produtos reutilizável).
- Add (shadcn): `src/components/ui/select.tsx`, `src/components/ui/popover.tsx`.
- Modify: `src/components/CartOrder.tsx` — barra de ações admin.
- Modify: `src/components/Order.tsx` — botão "Novo pedido" (admin).

---

## PARTE A — BACKEND

### Task 1: Test infra (Jest + @swc/jest + Supertest) e `app` exportável

**Files:**
- Modify: `package.json` (scripts + devDeps)
- Create: `jest.config.js`
- Modify: `src/app/app.ts` (exportar `app`)
- Create: `src/app/server.ts` (bootstrap `listen`)
- Test: `src/__tests__/smoke.test.ts`

**Interfaces:**
- Produces: `app` (Express instance) exportado de `src/app/app.ts` sem chamar `listen`. Bootstrap movido para `src/app/server.ts`.

- [ ] **Step 1: Instalar devDeps de teste**

```bash
cd /home/ricardo/Desktop/JATO/jato-food-backend
yarn add -D jest @swc/jest supertest @types/supertest
```

- [ ] **Step 2: Criar `jest.config.js`**

```js
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.(t|j)s$': ['@swc/jest'],
  },
  moduleNameMapper: {
    '^@app/(.*)$': '<rootDir>/src/app/$1',
    '^@config/(.*)$': '<rootDir>/src/app/config/$1',
  },
  clearMocks: true,
};
```

- [ ] **Step 3: Adicionar script de teste ao `package.json`**

No bloco `"scripts"`, adicionar:

```json
"test": "jest --runInBand"
```

- [ ] **Step 4: Refactor `app.ts` para exportar `app` sem `listen`**

Substituir o fim de `src/app/app.ts` (linhas ~28-52, o bloco `PORT`/`setupWebsocket`/`listen`) por exportações; mover o arranque para `server.ts`. Resultado de `app.ts`:

```ts
import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import 'express-async-errors';

import AppError from './errors/AppError';

import http from 'node:http';

import routes from './routes';

const app = express();
const server = http.createServer(app);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // eslint-disable-next-line @typescript-eslint/naming-convention
    interface Request {
      user: {
        id: string;
      };
    }
  }
}

app.use(cors());
app.use(express.json());
app.use(routes);

app.use(
  async (err: Error, req: Request, response: Response, _: NextFunction) => {
    if ((err as unknown as AppError).statusCode) {
      return response
        .status((err as unknown as AppError).statusCode)
        .json({ ...err, message: err.message || err.name, type: 'AppError' });
    }

    console.error(err);

    return response.status(500).json({ error: 'Internal server error' });
  }
);

export { app, server };
```

- [ ] **Step 5: Criar `src/app/server.ts` com o bootstrap**

```ts
import { app, server } from './app';
import { setupWebsocket } from './websocket';

const PORT = process.env.PORT || 3333;

setupWebsocket(server);

server.listen(PORT, () => {
  console.log(`🚀 Rodando na porta ${PORT}`, new Date());
});
```

- [ ] **Step 6: Atualizar scripts de arranque para apontar a `server.ts`**

No `package.json`, mudar:
- `"start": "tsx --tsconfig ./tsconfig.json src/app/server.ts"`
- `"production-start": "node dist/src/app/server.js --use-strict"`

- [ ] **Step 7: Escrever smoke test**

`src/__tests__/smoke.test.ts`:

```ts
import request from 'supertest';
import { app } from '@app/app';

describe('app smoke', () => {
  it('responde 401 sem token em GET /order', async () => {
    const res = await request(app).get('/order');
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 8: Correr o teste**

Run: `yarn test src/__tests__/smoke.test.ts`
Expected: PASS (1 test). Confirma que `app` arranca sem abrir porta nem websocket.

- [ ] **Step 9: Confirmar build e arranque manual**

Run: `yarn build`
Expected: sem erros de tipo.

- [ ] **Step 10: Commit**

```bash
git add package.json yarn.lock jest.config.js src/app/app.ts src/app/server.ts src/__tests__/smoke.test.ts
git commit -m "test: setup jest+supertest e app exportável (server.ts)"
```

---

### Task 2: `maskPhone` helper (TDD)

**Files:**
- Create: `src/app/utils/orderHelpers.ts`
- Test: `src/__tests__/helpers/orderHelpers.test.ts`

**Interfaces:**
- Produces: `maskPhone(phone: string | null | undefined): string` — devolve número mascarado: 2 primeiros + `•` para cada dígito do meio + 3 últimos. Strings com ≤5 dígitos → todos os dígitos mascarados exceto regra abaixo. `null`/`undefined`/`''` → `''`.

- [ ] **Step 1: Escrever o teste a falhar**

`src/__tests__/helpers/orderHelpers.test.ts`:

```ts
import { maskPhone } from '@app/utils/orderHelpers';

describe('maskPhone', () => {
  it('mostra 2 primeiros e 3 últimos, resto •', () => {
    expect(maskPhone('912345789')).toBe('91••••789');
  });

  it('número com 6 dígitos: 2 + 1 mascarado + 3', () => {
    expect(maskPhone('123456')).toBe('12•456');
  });

  it('5 ou menos dígitos: mascara tudo após os 2 primeiros', () => {
    expect(maskPhone('12345')).toBe('12•••');
  });

  it('vazio/nulo devolve string vazia', () => {
    expect(maskPhone('')).toBe('');
    expect(maskPhone(null)).toBe('');
    expect(maskPhone(undefined)).toBe('');
  });
});
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test orderHelpers`
Expected: FAIL ("maskPhone is not a function" / módulo não existe).

- [ ] **Step 3: Implementar `maskPhone`**

`src/app/utils/orderHelpers.ts`:

```ts
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';

  const digits = phone.trim();
  if (digits.length <= 2) return digits;

  const start = digits.slice(0, 2);

  if (digits.length <= 5) {
    return start + '•'.repeat(digits.length - 2);
  }

  const end = digits.slice(-3);
  const middleCount = digits.length - 5;

  return start + '•'.repeat(middleCount) + end;
}
```

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test orderHelpers`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/orderHelpers.ts src/__tests__/helpers/orderHelpers.test.ts
git commit -m "feat(order): helper maskPhone (TDD)"
```

---

### Task 3: `buildOrderItemsData` helper — itens + total correto (TDD)

**Files:**
- Modify: `src/app/utils/orderHelpers.ts`
- Test: `src/__tests__/helpers/orderHelpers.test.ts` (adicionar describe)

**Interfaces:**
- Consumes: produtos vindos da DB no formato `{ id: string; price: number; name: string }[]`.
- Produces:
  `buildOrderItems(products: {id:string; price:number}[], requested: {id:string; quantity:number}[]): { items: {product_id:string; price:number; quantity:number}[]; total:number }`
  — junta cada produto da DB com a quantidade pedida; `total = Σ price*quantity`. Produtos pedidos sem match na DB são ignorados (não entram nos itens nem no total).

- [ ] **Step 1: Escrever o teste a falhar**

Adicionar a `src/__tests__/helpers/orderHelpers.test.ts`:

```ts
import { buildOrderItems } from '@app/utils/orderHelpers';

describe('buildOrderItems', () => {
  const dbProducts = [
    { id: 'a', price: 10 },
    { id: 'b', price: 2.5 },
  ];

  it('calcula total como price*quantity e monta itens', () => {
    const { items, total } = buildOrderItems(dbProducts, [
      { id: 'a', quantity: 2 },
      { id: 'b', quantity: 3 },
    ]);
    expect(total).toBe(27.5); // 10*2 + 2.5*3
    expect(items).toEqual([
      { product_id: 'a', price: 10, quantity: 2 },
      { product_id: 'b', price: 2.5, quantity: 3 },
    ]);
  });

  it('ignora produtos pedidos sem match na DB', () => {
    const { items, total } = buildOrderItems(dbProducts, [
      { id: 'a', quantity: 1 },
      { id: 'zzz', quantity: 9 },
    ]);
    expect(total).toBe(10);
    expect(items).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test orderHelpers`
Expected: FAIL ("buildOrderItems is not a function").

- [ ] **Step 3: Implementar `buildOrderItems`**

Adicionar a `src/app/utils/orderHelpers.ts`:

```ts
interface DbProduct {
  id: string;
  price: number;
}

interface RequestedProduct {
  id: string;
  quantity: number;
}

export function buildOrderItems(
  products: DbProduct[],
  requested: RequestedProduct[]
) {
  const items = products
    .map((product) => {
      const match = requested.find((r) => r.id === product.id);
      if (!match) return null;
      return {
        product_id: product.id,
        price: product.price,
        quantity: match.quantity,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const total = items.reduce((acc, it) => acc + it.price * it.quantity, 0);

  return { items, total };
}
```

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test orderHelpers`
Expected: PASS (todos os describes).

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/orderHelpers.ts src/__tests__/helpers/orderHelpers.test.ts
git commit -m "feat(order): helper buildOrderItems com total correto (TDD)"
```

---

### Task 4: `formatOrderForSocket` helper + `phone_number` mascarado (TDD)

**Files:**
- Modify: `src/app/utils/orderHelpers.ts`
- Modify: `src/app/websocket.ts` (tipo `ICreatedOrderSocket`)
- Test: `src/__tests__/helpers/orderHelpers.test.ts`

**Interfaces:**
- Consumes: `maskPhone`.
- Produces:
  `formatOrderForSocket(order)` onde `order` é um `Order` Prisma com includes `table: {number}`, `user: {phone_number}`, `order_items: [{id, price, quantity, checked, product: {name}}]`. Devolve:
  `{ ...orderScalars, table: number, phone_number: string (mascarado), order_items: [{id, name, price, quantity, checked}] }`.

- [ ] **Step 1: Atualizar o tipo `ICreatedOrderSocket` em `src/app/websocket.ts`**

Em `src/app/websocket.ts`, alterar o tipo (linhas ~71-79) para incluir `phone_number`:

```ts
export type ICreatedOrderSocket = Order & {
  table: number;
  phone_number: string;
  order_items: {
    id: string;
    name: string;
    quantity: number;
    price: number;
    checked?: boolean;
  }[];
};
```

- [ ] **Step 2: Escrever o teste a falhar**

Adicionar a `src/__tests__/helpers/orderHelpers.test.ts`:

```ts
import { formatOrderForSocket } from '@app/utils/orderHelpers';

describe('formatOrderForSocket', () => {
  const raw = {
    id: 'o1',
    order_number: 5,
    total: 20,
    user_id: 'u1',
    table_id: 't1',
    status: 'Preparing',
    created_at: new Date('2026-06-30T10:00:00Z'),
    updated_at: new Date('2026-06-30T10:00:00Z'),
    table: { number: 7 },
    user: { phone_number: '912345789' },
    order_items: [
      {
        id: 'i1',
        price: 10,
        quantity: 2,
        checked: false,
        product: { name: 'Burger' },
      },
    ],
  };

  it('achata table, mascara telemóvel e formata itens', () => {
    const out = formatOrderForSocket(raw as any);
    expect(out.table).toBe(7);
    expect(out.phone_number).toBe('91••••789');
    expect(out.order_items).toEqual([
      { id: 'i1', name: 'Burger', price: 10, quantity: 2, checked: false },
    ]);
    expect(out.id).toBe('o1');
  });
});
```

- [ ] **Step 3: Correr e confirmar que falha**

Run: `yarn test orderHelpers`
Expected: FAIL ("formatOrderForSocket is not a function").

- [ ] **Step 4: Implementar `formatOrderForSocket`**

Adicionar a `src/app/utils/orderHelpers.ts`:

```ts
interface RawOrderItem {
  id: string;
  price: number;
  quantity: number;
  checked?: boolean;
  product: { name: string };
}

interface RawOrder {
  table: { number: number };
  user: { phone_number: string | null };
  order_items: RawOrderItem[];
  [key: string]: any;
}

export function formatOrderForSocket(order: RawOrder) {
  const { table, user, order_items, ...rest } = order;

  return {
    ...rest,
    table: table.number,
    phone_number: maskPhone(user?.phone_number),
    order_items: order_items.map((item) => ({
      id: item.id,
      name: item.product.name,
      price: item.price,
      quantity: item.quantity,
      checked: item.checked,
    })),
  };
}
```

- [ ] **Step 5: Correr e confirmar que passa**

Run: `yarn test orderHelpers`
Expected: PASS.

- [ ] **Step 6: Confirmar build (o novo tipo não pode quebrar o websocket)**

Run: `yarn build`
Expected: pode falhar em `OrderController.ts` porque os formatadores inline ainda não devolvem `phone_number`. Isso é resolvido na Task 5. Se falhar SÓ por isso, prosseguir; senão corrigir.

- [ ] **Step 7: Commit**

```bash
git add src/app/utils/orderHelpers.ts src/app/websocket.ts src/__tests__/helpers/orderHelpers.test.ts
git commit -m "feat(order): formatOrderForSocket com phone_number mascarado (TDD)"
```

---

### Task 5: Refactor `OrderController` (find/create/update) para usar helpers

**Files:**
- Modify: `src/app/controllers/OrderController.ts`

**Interfaces:**
- Consumes: `buildOrderItems`, `formatOrderForSocket` de `@app/utils/orderHelpers`.
- Produces: `find`, `create`, `update` passam a incluir `user: { select: { phone_number: true } }` nos queries e a devolver/emitir `phone_number` mascarado. `create` usa `buildOrderItems` (total correto).

- [ ] **Step 1: Atualizar imports e `find`**

No topo de `src/app/controllers/OrderController.ts`, adicionar:

```ts
import {
  buildOrderItems,
  formatOrderForSocket,
} from '@app/utils/orderHelpers';
```

Em `find` (linhas ~31-55), adicionar `user` ao include e usar o formatador. Substituir o corpo do `find` por:

```ts
async find(req: Request, res: Response) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: req.user.id },
  });

  const response = await prisma.order.findMany({
    where: { ...(user.role === 'ADMIN' ? {} : { user_id: user.id }) },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  const formatedResponse = response.map((order) =>
    formatOrderForSocket(order as any)
  );

  return res.json(formatedResponse);
}
```

- [ ] **Step 2: Refactor `create` para usar `buildOrderItems` e incluir `user`**

Substituir o corpo de `create` (linhas ~58-143). Pontos-chave: usar `buildOrderItems` para `items`+`total`; incluir `user` no `findFirstOrThrow` do pedido criado; emitir via `formatOrderForSocket`:

```ts
async create(req: Request, res: Response) {
  const { products, table_number } = req.body as ICreateOrder;
  const user_id = req.user.id;

  const productIds = products.map((pr) => pr.id);
  if (productIds.length === 0)
    throw new AppError('Nenhum produto selecionado');

  const allProducts = await prisma.products.findMany({
    where: { id: { in: productIds } },
    select: { id: true, price: true, name: true },
  });

  const { items, total } = buildOrderItems(allProducts, products);

  const lastOrder = await prisma.order.findFirst({
    orderBy: { created_at: 'desc' },
  });
  const lastOrderNumber = (lastOrder?.order_number || 0) + 1;

  const table = await prisma.tables.findFirstOrThrow({
    where: { number: Number(table_number) },
  });

  const { order_id } = await prisma.$transaction<{ order_id: string }>(
    async (tx) => {
      const order = await tx.order.create({
        data: {
          total,
          user_id,
          order_number: lastOrderNumber,
          table_id: table.id,
        },
      });

      await tx.orderItem.createMany({
        data: items.map((it) => ({ ...it, order_id: order.id })),
      });

      return { order_id: order.id };
    }
  );

  const createdOrder = await prisma.order.findFirstOrThrow({
    where: { id: order_id },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  await createOrderSocket({
    user_id,
    order: formatOrderForSocket(createdOrder as any),
  });

  return res.send();
}
```

- [ ] **Step 3: Refactor `update` para incluir `user` e usar o formatador**

Substituir o corpo de `update` (linhas ~145-184):

```ts
async update(req: Request, res: Response) {
  const { id } = req.params;
  const { status } = req.body as IUpdateOrder;

  const _order = await prisma.order.update({
    data: { status },
    where: { id },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  updateOrderSocket({
    user_id: _order.user_id,
    order: formatOrderForSocket(_order as any),
  });

  return res.send();
}
```

- [ ] **Step 4: Build limpo**

Run: `yarn build`
Expected: sem erros de tipo.

- [ ] **Step 5: Smoke test continua a passar**

Run: `yarn test`
Expected: PASS (helpers + smoke).

- [ ] **Step 6: Commit**

```bash
git add src/app/controllers/OrderController.ts
git commit -m "refactor(order): find/create/update usam helpers + phone_number"
```

---

### Task 6: Validadores Zod para os novos endpoints

**Files:**
- Create: `src/app/validators/order.ts`

**Interfaces:**
- Produces: `createOrderAdminValidator`, `updateOrderItemsValidator`, `updateOrderStatusValidator` (middlewares `validateRequest`). Tipos exportados: `ICreateOrderAdmin`, `IUpdateOrderItems`, `IUpdateOrderStatus`.

- [ ] **Step 1: Criar `src/app/validators/order.ts`**

```ts
import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';
import validator from 'validator';

const productItemSchema = z.object({
  id: z.string().min(1),
  quantity: z.number().positive(),
});

const createOrderAdminSchema = z.object({
  table_number: z.string().or(z.number()).transform(String),
  phone_number: z
    .string({ required_error: 'É necessário um número de telemóvel' })
    .refine((v) => validator.isMobilePhone(v, 'pt-PT'), {
      message: 'Número de telemóvel inválido',
    }),
  products: z.array(productItemSchema).min(1, 'Nenhum produto selecionado'),
});

const updateOrderItemsSchema = z.object({
  products: z.array(productItemSchema).min(1, 'Nenhum produto selecionado'),
});

const updateOrderStatusSchema = z.object({
  status: z.enum(['Preparing', 'Delivered', 'Paid']),
});

export type ICreateOrderAdmin = z.infer<typeof createOrderAdminSchema>;
export type IUpdateOrderItems = z.infer<typeof updateOrderItemsSchema>;
export type IUpdateOrderStatus = z.infer<typeof updateOrderStatusSchema>;

export const createOrderAdminValidator = validateRequest({
  body: createOrderAdminSchema,
});
export const updateOrderItemsValidator = validateRequest({
  body: updateOrderItemsSchema,
});
export const updateOrderStatusValidator = validateRequest({
  body: updateOrderStatusSchema,
});
```

- [ ] **Step 2: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/app/validators/order.ts
git commit -m "feat(order): validadores Zod para endpoints admin"
```

---

### Task 7: `createByAdmin` — criar pedido manual (find/create user por telemóvel)

**Files:**
- Modify: `src/app/controllers/OrderController.ts`

**Interfaces:**
- Consumes: `ICreateOrderAdmin`, `buildOrderItems`, `formatOrderForSocket`, `createOrderSocket`.
- Produces: método `createByAdmin(req, res)` no `OrderController`.

- [ ] **Step 1: Adicionar import do tipo**

No topo de `OrderController.ts`:

```ts
import { ICreateOrderAdmin } from '@app/validators/order';
```

- [ ] **Step 2: Implementar `createByAdmin`**

Adicionar como método na classe `OrderController` (antes do `update`):

```ts
async createByAdmin(req: Request, res: Response) {
  const { products, table_number, phone_number } =
    req.body as ICreateOrderAdmin;

  let customer = await prisma.user.findFirst({
    where: { phone_number },
  });

  if (!customer) {
    customer = await prisma.user.create({
      data: { phone_number },
    });
  }

  const productIds = products.map((pr) => pr.id);

  const allProducts = await prisma.products.findMany({
    where: { id: { in: productIds } },
    select: { id: true, price: true, name: true },
  });

  const { items, total } = buildOrderItems(allProducts, products);

  if (items.length === 0) throw new AppError('Nenhum produto válido');

  const lastOrder = await prisma.order.findFirst({
    orderBy: { created_at: 'desc' },
  });
  const lastOrderNumber = (lastOrder?.order_number || 0) + 1;

  const table = await prisma.tables.findFirstOrThrow({
    where: { number: Number(table_number) },
  });

  const { order_id } = await prisma.$transaction<{ order_id: string }>(
    async (tx) => {
      const order = await tx.order.create({
        data: {
          total,
          user_id: customer!.id,
          order_number: lastOrderNumber,
          table_id: table.id,
        },
      });

      await tx.orderItem.createMany({
        data: items.map((it) => ({ ...it, order_id: order.id })),
      });

      return { order_id: order.id };
    }
  );

  const createdOrder = await prisma.order.findFirstOrThrow({
    where: { id: order_id },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  await createOrderSocket({
    user_id: customer.id,
    order: formatOrderForSocket(createdOrder as any),
  });

  return res.send();
}
```

- [ ] **Step 3: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/app/controllers/OrderController.ts
git commit -m "feat(order): createByAdmin — pedido manual por telemóvel+mesa"
```

---

### Task 8: `updateItems` — editar itens (bloqueia Paid, recalcula total)

**Files:**
- Modify: `src/app/controllers/OrderController.ts`

**Interfaces:**
- Consumes: `IUpdateOrderItems`, `buildOrderItems`, `formatOrderForSocket`, `updateOrderSocket`.
- Produces: método `updateItems(req, res)`.

- [ ] **Step 1: Adicionar import do tipo**

```ts
import { ICreateOrderAdmin, IUpdateOrderItems } from '@app/validators/order';
```

- [ ] **Step 2: Implementar `updateItems`**

```ts
async updateItems(req: Request, res: Response) {
  const { id } = req.params;
  const { products } = req.body as IUpdateOrderItems;

  const existing = await prisma.order.findUniqueOrThrow({ where: { id } });

  if (existing.status === 'Paid') {
    throw new AppError('Não é possível editar um pedido pago');
  }

  const productIds = products.map((pr) => pr.id);
  const allProducts = await prisma.products.findMany({
    where: { id: { in: productIds } },
    select: { id: true, price: true, name: true },
  });

  const { items, total } = buildOrderItems(allProducts, products);
  if (items.length === 0) throw new AppError('Nenhum produto válido');

  await prisma.$transaction(async (tx) => {
    await tx.orderItem.deleteMany({ where: { order_id: id } });
    await tx.orderItem.createMany({
      data: items.map((it) => ({ ...it, order_id: id })),
    });
    await tx.order.update({ where: { id }, data: { total } });
  });

  const updated = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  updateOrderSocket({
    user_id: updated.user_id,
    order: formatOrderForSocket(updated as any),
  });

  return res.send();
}
```

- [ ] **Step 3: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/app/controllers/OrderController.ts
git commit -m "feat(order): updateItems — edição parcial (bloqueia Paid)"
```

---

### Task 9: `updateStatus` (select) + rotas + teste de integração

**Files:**
- Modify: `src/app/controllers/OrderController.ts`
- Modify: `src/app/routes/order.ts`
- Test: `src/__tests__/order.routes.test.ts`

**Interfaces:**
- Consumes: `IUpdateOrderStatus`. As rotas usam `is(['ADMIN'])` + validadores.
- Produces: método `updateStatus(req, res)`; rotas `POST /order/admin`, `PATCH /order/:id/items`, `PATCH /order/:id/status`.

- [ ] **Step 1: Implementar `updateStatus`** (idêntico ao `update`, semântica explícita de select)

Adicionar a `OrderController.ts`:

```ts
async updateStatus(req: Request, res: Response) {
  const { id } = req.params;
  const { status } = req.body as IUpdateOrderStatus;

  const _order = await prisma.order.update({
    data: { status },
    where: { id },
    include: {
      table: true,
      user: { select: { phone_number: true } },
      order_items: { include: { product: true } },
    },
  });

  updateOrderSocket({
    user_id: _order.user_id,
    order: formatOrderForSocket(_order as any),
  });

  return res.send();
}
```

Atualizar o import dos tipos:

```ts
import {
  ICreateOrderAdmin,
  IUpdateOrderItems,
  IUpdateOrderStatus,
} from '@app/validators/order';
```

- [ ] **Step 2: Atualizar `src/app/routes/order.ts`**

```ts
import { Router } from 'express';

import orderController from '@app/controllers/OrderController';
import is from '@app/middlewares/ensureAuthenticated';
import {
  createOrderAdminValidator,
  updateOrderItemsValidator,
  updateOrderStatusValidator,
} from '@app/validators/order';

const orderRouter = Router();

orderRouter.get('/', is(['USER', 'ADMIN']), orderController.find);
orderRouter.post('/', is(['USER', 'ADMIN']), orderController.create);
orderRouter.post(
  '/admin',
  is(['ADMIN']),
  createOrderAdminValidator,
  orderController.createByAdmin
);
orderRouter.patch(
  '/:id/items',
  is(['ADMIN']),
  updateOrderItemsValidator,
  orderController.updateItems
);
orderRouter.patch(
  '/:id/status',
  is(['ADMIN']),
  updateOrderStatusValidator,
  orderController.updateStatus
);
orderRouter.put('/:id', is(['ADMIN']), orderController.update);

export default orderRouter;
```

- [ ] **Step 3: Escrever teste de integração (auth guard)**

`src/__tests__/order.routes.test.ts` — testa que os endpoints exigem ADMIN sem precisar de DB (o `is` rejeita antes de tocar na DB quando o token falta):

```ts
import request from 'supertest';
import { app } from '@app/app';

describe('order admin routes — auth guard', () => {
  it('POST /order/admin sem token → 401', async () => {
    const res = await request(app)
      .post('/order/admin')
      .send({ table_number: '1', phone_number: '912345678', products: [] });
    expect(res.status).toBe(401);
  });

  it('PATCH /order/:id/items sem token → 401', async () => {
    const res = await request(app)
      .patch('/order/abc/items')
      .send({ products: [] });
    expect(res.status).toBe(401);
  });

  it('PATCH /order/:id/status sem token → 401', async () => {
    const res = await request(app)
      .patch('/order/abc/status')
      .send({ status: 'Paid' });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 4: Correr testes**

Run: `yarn test`
Expected: PASS (helpers + smoke + routes guard).

- [ ] **Step 5: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 6: Verificação manual com servidor a correr** (opcional mas recomendado)

Com a DB ligada e um token ADMIN válido, testar:

```bash
# arrancar
yarn start
# noutro terminal (substituir TOKEN, IDs):
curl -s -X POST http://localhost:3333/order/admin \
  -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" \
  -d '{"table_number":"1","phone_number":"912345678","products":[{"id":"PROD_ID","quantity":2}]}' -i
```

Expected: `200`. Confirmar na DB que o `total` = price*quantity e que o User foi criado/reutilizado.

- [ ] **Step 7: Commit**

```bash
git add src/app/controllers/OrderController.ts src/app/routes/order.ts src/__tests__/order.routes.test.ts
git commit -m "feat(order): updateStatus + rotas admin (POST /admin, PATCH items/status)"
```

---

## PARTE B — FRONTEND

> Trabalhar no repo `jato-food`, branch a partir de `feat/rebranding` (a UI nova assenta no rebranding). Verificação por `tsc`/`build` + screenshots.

### Task 10: Serviços de API + tipo `phone_number`

**Files:**
- Modify: `src/service/order.ts`

**Interfaces:**
- Produces:
  - `IFindOrders` ganha `phone_number: string` (já mascarado).
  - `createOrderAdmin(data: { table_number: string; phone_number: string; products: {id:string;quantity:number}[] }): Promise<void>`
  - `updateOrderItems(order_id: string, products: {id:string;quantity:number}[]): Promise<void>`
  - `updateOrderStatus(order_id: string, status: OrderStatus): Promise<void>`

- [ ] **Step 1: Adicionar `phone_number` ao tipo e os 3 serviços**

Em `src/service/order.ts`, alterar o tipo `IFindOrders` (linha ~50) e adicionar serviços no fim:

```ts
export type IFindOrders = Order & {
  order_number: number;
  phone_number: string;
  order_items: IOrderItem[];
};
```

No fim do ficheiro:

```ts
interface IProductInput {
  id: string;
  quantity: number;
}

export const createOrderAdmin = async (data: {
  table_number: string;
  phone_number: string;
  products: IProductInput[];
}) => {
  await api.post('/order/admin', data);
};

export const updateOrderItems = async (
  order_id: string,
  products: IProductInput[]
) => {
  await api.patch(`/order/${order_id}/items`, { products });
};

export const updateOrderStatus = async (
  order_id: string,
  status: OrderStatus
) => {
  await api.patch(`/order/${order_id}/status`, { status });
};
```

- [ ] **Step 2: Typecheck**

Run (em `jato-food`): `npx tsc --noEmit`
Expected: pode acusar `phone_number` em falta onde se constроem objetos `IFindOrders` (sockets em `Order.tsx`). Resolver na Task 14; se for só isso, prosseguir.

- [ ] **Step 3: Commit**

```bash
git add src/service/order.ts
git commit -m "feat(order): serviços admin + phone_number no tipo"
```

---

### Task 11: Instalar shadcn `select` + `popover`; `OrderCustomerPopover`

**Files:**
- Add: `src/components/ui/select.tsx`, `src/components/ui/popover.tsx`
- Create: `src/components/OrderCustomerPopover.tsx`

**Interfaces:**
- Produces: `OrderCustomerPopover({ phone, table, createdAt }: { phone: string; table: string|number; createdAt: Date })`.

- [ ] **Step 1: Adicionar componentes shadcn**

```bash
cd /home/ricardo/Desktop/JATO/jato-food
npx shadcn@latest add select popover
```

(Se o CLI pedir confirmações, aceitar os defaults. Confirmar que cria `src/components/ui/select.tsx` e `popover.tsx`.)

- [ ] **Step 2: Criar `OrderCustomerPopover.tsx`**

```tsx
'use client';

import { Info, Phone } from 'lucide-react';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

interface Props {
  phone: string;
  table: string | number;
  createdAt: Date;
}

export const OrderCustomerPopover = ({ phone, table, createdAt }: Props) => {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          title="Detalhes do cliente"
          className="text-charcoal/50 transition-colors hover:text-flame"
        >
          <Info className="h-5 w-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 rounded-2xl border-charcoal/10">
        <p className="mb-2 font-display text-sm font-bold text-charcoal">
          Cliente
        </p>
        <div className="flex items-center gap-2 text-sm text-charcoal/70">
          <Phone className="h-4 w-4 text-flame" />
          {phone || '—'}
        </div>
        <p className="mt-2 text-xs text-charcoal/50">
          Mesa {table} · {format(createdAt, 'PP, HH:mm', { locale: pt })}
        </p>
      </PopoverContent>
    </Popover>
  );
};
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: sem novos erros deste ficheiro.

- [ ] **Step 4: Commit**

```bash
git add src/components/ui/select.tsx src/components/ui/popover.tsx src/components/OrderCustomerPopover.tsx components.json
git commit -m "feat(order): popover de detalhes do cliente + shadcn select/popover"
```

---

### Task 12: `OrderStatusSelect`

**Files:**
- Create: `src/components/OrderStatusSelect.tsx`

**Interfaces:**
- Consumes: `updateOrderStatus`, `ORDER_STATUS_META`.
- Produces: `OrderStatusSelect({ orderId, status }: { orderId: string; status: OrderStatus })`.

- [ ] **Step 1: Criar `OrderStatusSelect.tsx`**

```tsx
'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { OrderStatus, updateOrderStatus } from '@/service/order';
import { ORDER_STATUS_META } from '@/constants/orderStatus';
import { cn } from '@/lib/utils';

interface Props {
  orderId: string;
  status: OrderStatus;
}

const ORDER: OrderStatus[] = ['Preparing', 'Delivered', 'Paid'];

export const OrderStatusSelect = ({ orderId, status }: Props) => {
  const [value, setValue] = useState<OrderStatus>(status);
  const [saving, setSaving] = useState(false);

  async function handleChange(next: string) {
    const prev = value;
    setValue(next as OrderStatus);
    setSaving(true);
    try {
      await updateOrderStatus(orderId, next as OrderStatus);
    } catch {
      setValue(prev);
      toast.error('Não foi possível mudar o estado');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Select value={value} onValueChange={handleChange} disabled={saving}>
      <SelectTrigger
        className={cn(
          'h-8 w-[140px] rounded-full border-2 text-xs font-semibold',
          ORDER_STATUS_META[value].border,
          ORDER_STATUS_META[value].soft
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ORDER.map((s) => (
          <SelectItem key={s} value={s}>
            {ORDER_STATUS_META[s].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: sem novos erros.

- [ ] **Step 3: Commit**

```bash
git add src/components/OrderStatusSelect.tsx
git commit -m "feat(order): select de estado do pedido (admin)"
```

---

### Task 13: `OrderProductPicker` (seletor reutilizável)

**Files:**
- Create: `src/components/OrderProductPicker.tsx`

**Interfaces:**
- Produces: `OrderProductPicker({ value, onChange }: { value: Record<string, number>; onChange: (next: Record<string, number>) => void })` — lista produtos (via `getProducts`), com +/− por produto; `value` é mapa `productId → quantity`. Também exporta `useProductsTotal(value, products)` helper inline (cálculo do total).

- [ ] **Step 1: Criar `OrderProductPicker.tsx`**

```tsx
'use client';

import { Loader, MinusCircle, PlusCircle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';

import { getProducts } from '@/service/products';
import { cn } from '@/lib/utils';

interface Props {
  value: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
}

export const OrderProductPicker = ({ value, onChange }: Props) => {
  const session = useSession();

  const { data: products = [], isLoading } = useQuery({
    queryFn: () => getProducts(session.data?.jwt || ''),
    queryKey: ['/products'],
    enabled: !!session.data?.jwt,
  });

  if (isLoading) {
    return <Loader size={24} className="animate-spin text-flame" />;
  }

  function setQty(id: string, qty: number) {
    const next = { ...value };
    if (qty <= 0) delete next[id];
    else next[id] = qty;
    onChange(next);
  }

  return (
    <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
      {products.map((pr) => {
        const qty = value[pr.id] || 0;
        const active = qty > 0;
        return (
          <div
            key={pr.id}
            className={cn(
              'flex items-center justify-between rounded-xl border px-3 py-2',
              active ? 'border-flame/40 bg-flame/5' : 'border-charcoal/10'
            )}
          >
            <div>
              <p className="font-medium text-charcoal">{pr.name}</p>
              <p className="text-sm text-charcoal/50">{pr.price}€</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={qty < 1}
                onClick={() => setQty(pr.id, qty - 1)}
                className="text-charcoal/60 transition-colors hover:text-flame disabled:opacity-30"
              >
                <MinusCircle className="h-6 w-6" />
              </button>
              <span className="w-5 text-center font-semibold">{qty}</span>
              <button
                type="button"
                onClick={() => setQty(pr.id, qty + 1)}
                className="text-flame transition-transform hover:scale-110"
              >
                <PlusCircle className="h-6 w-6" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: sem novos erros.

- [ ] **Step 3: Commit**

```bash
git add src/components/OrderProductPicker.tsx
git commit -m "feat(order): seletor de produtos reutilizável"
```

---

### Task 14: `ModalCreateOrder` + botão "Novo pedido" + corrigir sockets

**Files:**
- Create: `src/components/ModalCreateOrder.tsx`
- Modify: `src/components/Order.tsx`
- Modify: `src/components/Order.tsx` (sockets — garantir `phone_number` no objeto)

**Interfaces:**
- Consumes: `createOrderAdmin`, `OrderProductPicker`, `getProducts`.
- Produces: `ModalCreateOrder()` (botão + dialog autocontido). Renderizado só para ADMIN dentro de `Order.tsx`.

- [ ] **Step 1: Criar `ModalCreateOrder.tsx`**

```tsx
'use client';

import { useMemo, useState } from 'react';
import { PlusCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OrderProductPicker } from './OrderProductPicker';
import { createOrderAdmin } from '@/service/order';
import { getProducts } from '@/service/products';

export const ModalCreateOrder = () => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [table, setTable] = useState('');
  const [phone, setPhone] = useState('');
  const [items, setItems] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  const { data: products = [] } = useQuery({
    queryFn: () => getProducts(session.data?.jwt || ''),
    queryKey: ['/products'],
    enabled: !!session.data?.jwt,
  });

  const total = useMemo(
    () =>
      products
        .reduce((acc, p) => acc + (items[p.id] || 0) * p.price, 0)
        .toFixed(2),
    [products, items]
  );

  function reset() {
    setTable('');
    setPhone('');
    setItems({});
  }

  async function handleCreate() {
    if (!table) return toast.warning('Indica a mesa');
    if (!phone) return toast.warning('Indica o telemóvel');
    const products_ = Object.entries(items).map(([id, quantity]) => ({
      id,
      quantity,
    }));
    if (products_.length === 0) return toast.warning('Adiciona produtos');

    setSaving(true);
    try {
      await createOrderAdmin({
        table_number: table,
        phone_number: phone,
        products: products_,
      });
      toast.success('Pedido criado');
      reset();
      setOpen(false);
    } catch {
      toast.error('Não foi possível criar o pedido');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="jato-flame inline-flex items-center gap-2 rounded-full px-5 py-2.5 font-semibold text-white shadow-md shadow-flame/25 transition-transform hover:scale-[1.02]">
          <PlusCircle className="h-5 w-5" />
          Novo pedido
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Novo pedido</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Mesa</Label>
            <Input
              type="number"
              value={table}
              onChange={(e) => setTable(e.target.value)}
            />
          </div>
          <div>
            <Label>Telemóvel</Label>
            <Input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
        </div>
        <OrderProductPicker value={items} onChange={setItems} />
        <div className="flex items-center justify-between">
          <span className="font-display font-bold text-charcoal">
            Total: <span className="text-flame">{total}€</span>
          </span>
          <button
            onClick={handleCreate}
            disabled={saving}
            className="jato-flame rounded-full px-5 py-2 font-semibold text-white disabled:opacity-60"
          >
            Criar pedido
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
```

- [ ] **Step 2: Inserir botão em `Order.tsx` (só admin) e corrigir sockets**

Em `src/components/Order.tsx`: importar `ModalCreateOrder` e `useSession` (já importado). Acrescentar, no topo do `return`, antes do `ButtonStatusOrder`, uma barra só-admin:

```tsx
{session.data?.user.role === 'ADMIN' && (
  <div className="mb-4 flex w-full justify-end">
    <ModalCreateOrder />
  </div>
)}
```

Os handlers de socket `order_created`/`order_updated` recebem o objeto já com `phone_number` do backend (Task 4/5), por isso o tipo encaixa sem mudança de runtime. Se o `tsc` acusar `phone_number` em falta em algum objeto literal construído à mão, adicionar `phone_number: data.phone_number`.

- [ ] **Step 3: Typecheck + build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos.

- [ ] **Step 4: Commit**

```bash
git add src/components/ModalCreateOrder.tsx src/components/Order.tsx
git commit -m "feat(order): modal criar pedido manual (admin)"
```

---

### Task 15: `ModalEditOrder` + integrar barra de ações no `CartOrder`

**Files:**
- Create: `src/components/ModalEditOrder.tsx`
- Modify: `src/components/CartOrder.tsx`

**Interfaces:**
- Consumes: `updateOrderItems`, `OrderProductPicker`, `OrderStatusSelect`, `OrderCustomerPopover`.
- Produces: `ModalEditOrder({ order }: { order: Orders })`. `CartOrder` ganha barra de ações admin (popover detalhes + select estado + editar).

- [ ] **Step 1: Criar `ModalEditOrder.tsx`**

```tsx
'use client';

import { useEffect, useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { OrderProductPicker } from './OrderProductPicker';
import { updateOrderItems } from '@/service/order';
import { getProducts } from '@/service/products';
import { Orders } from './Order';

interface Props {
  order: Orders;
}

export const ModalEditOrder = ({ order }: Props) => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data: products = [] } = useQuery({
    queryFn: () => getProducts(session.data?.jwt || ''),
    queryKey: ['/products'],
    enabled: !!session.data?.jwt,
  });

  // mapa inicial productId->quantity. order_items tem name; cruzar por name→id.
  const initial = useMemo(() => {
    const map: Record<string, number> = {};
    order.order_items.forEach((it) => {
      const product = products.find((p) => p.name === it.name);
      if (product) map[product.id] = it.quantity;
    });
    return map;
  }, [order.order_items, products]);

  const [items, setItems] = useState<Record<string, number>>(initial);

  // re-sync quando os produtos carregam (initial passa de {} a preenchido)
  useEffect(() => {
    setItems(initial);
  }, [initial]);

  const total = useMemo(
    () =>
      products
        .reduce((acc, p) => acc + (items[p.id] || 0) * p.price, 0)
        .toFixed(2),
    [products, items]
  );

  async function handleSave() {
    const products_ = Object.entries(items).map(([id, quantity]) => ({
      id,
      quantity,
    }));
    if (products_.length === 0) return toast.warning('Adiciona produtos');
    setSaving(true);
    try {
      await updateOrderItems(order.id, products_);
      toast.success('Pedido atualizado');
      setOpen(false);
    } catch {
      toast.error('Não foi possível atualizar o pedido');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          title="Editar pedido"
          className="text-charcoal/50 transition-colors hover:text-flame"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">
            Editar pedido #{order.order_number}
          </DialogTitle>
        </DialogHeader>
        <OrderProductPicker value={items} onChange={setItems} />
        <div className="flex items-center justify-between">
          <span className="font-display font-bold text-charcoal">
            Total: <span className="text-flame">{total}€</span>
          </span>
          <button
            onClick={handleSave}
            disabled={saving}
            className="jato-flame rounded-full px-5 py-2 font-semibold text-white disabled:opacity-60"
          >
            Guardar
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
```

- [ ] **Step 2: Integrar barra de ações admin no `CartOrder.tsx`**

Em `src/components/CartOrder.tsx`: importar os novos componentes:

```tsx
import { OrderCustomerPopover } from './OrderCustomerPopover';
import { OrderStatusSelect } from './OrderStatusSelect';
import { ModalEditOrder } from './ModalEditOrder';
```

Definir `isAdmin` dentro do componente:

```tsx
const isAdmin = user?.user.role === 'ADMIN';
```

Substituir o badge de estado estático (o `<p>` com `status.label`) por: para admin, o `OrderStatusSelect`; para cliente, mantém o badge. Ou seja, trocar:

```tsx
<p className={cn('mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', status.soft)}>
  {status.label}
</p>
```

por:

```tsx
{isAdmin ? (
  <div className="mt-1.5">
    <OrderStatusSelect orderId={data.id} status={data.status} />
  </div>
) : (
  <p className={cn('mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', status.soft)}>
    {status.label}
  </p>
)}
```

E na barra inferior do card (onde está `X{n} Produtos` + `ButtonOrderAction`), adicionar, só para admin, o popover de detalhes e o editar (este último só se não-pago). Substituir essa `div` por:

```tsx
<div className="mt-2 flex flex-row items-center justify-between">
  <div className="flex items-center gap-3">
    <span className="text-sm text-charcoal/50">
      {data.order_items.length} produto
      {data.order_items.length === 1 ? '' : 's'}
    </span>
    {isAdmin && (
      <OrderCustomerPopover
        phone={data.phone_number}
        table={data.table}
        createdAt={data.created_at}
      />
    )}
    {isAdmin && data.status !== 'Paid' && <ModalEditOrder order={data} />}
  </div>
  <ButtonOrderAction status={data.status} order_id={data.id} />
</div>
```

- [ ] **Step 3: Typecheck + build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos.

- [ ] **Step 4: Commit**

```bash
git add src/components/ModalEditOrder.tsx src/components/CartOrder.tsx
git commit -m "feat(order): modal editar + barra de ações admin no card"
```

---

### Task 16: Verificação visual (preview temporário) + limpeza

**Files:**
- Create (temp): `src/app/brand-preview/page.tsx`
- Delete no fim.

- [ ] **Step 1: Criar preview que monta um card admin com dados fictícios**

`src/app/brand-preview/page.tsx` — montar `CartOrder` dentro de um `SessionProvider` fake não é trivial; em alternativa, montar diretamente os subcomponentes visuais (`OrderStatusSelect`, `OrderCustomerPopover`, e o `ModalCreateOrder` trigger) num cartão estático, como foi feito no rebranding. Reutilizar o padrão do preview do rebranding (cartões estáticos com `ORDER_STATUS_META`), adicionando os novos controlos visualmente.

(Conteúdo análogo ao preview usado no rebranding; o objetivo é só screenshot dos controlos novos.)

- [ ] **Step 2: Arrancar dev (a partir de `jato-food`) e screenshot**

```bash
cd /home/ricardo/Desktop/JATO/jato-food
npx next dev -p 3142 &
# esperar "Ready", depois:
google-chrome --headless=new --no-sandbox --window-size=1200,800 \
  --screenshot=/tmp/lote1-preview.png http://localhost:3142/brand-preview
```

Expected: imagem mostra o select de estado, popover e botão "Novo pedido" no visual flame/charcoal.

- [ ] **Step 3: Apagar o preview**

```bash
rm -rf src/app/brand-preview
```

- [ ] **Step 4: Build final limpo**

Run: `npx next build`
Expected: 10 rotas (sem brand-preview), sem erros.

- [ ] **Step 5: Commit (se houver algo) e fim**

```bash
git status   # confirmar que brand-preview não ficou
```

---

## Self-review (cobertura do spec)

- **Criar pedido manual (telemóvel+mesa, find/create user):** Task 7 (BE) + Task 14 (FE). ✓
- **Edição parcial de itens (bloqueia Paid, total recalcula):** Task 8 (BE) + Task 15 (FE). ✓
- **Mudança manual de estado por select (incl. Paid):** Task 9 (BE) + Task 12/15 (FE). ✓
- **Icon de detalhes → telemóvel mascarado:** Task 2 (maskPhone) + Task 4/5 (BE envia mascarado) + Task 11 (popover) + Task 15 (integração). ✓
- **Sincronização socket cliente+admin:** Tasks 5/7/8/9 emitem `order_created`/`order_updated` existentes. ✓
- **Máscara no backend (2+3):** Task 2 + Task 4. ✓
- **Só ADMIN:** rotas `is(['ADMIN'])` (Task 9); FE guards `role==='ADMIN'` (Tasks 14/15). ✓
- **Sem alterações de schema:** confirmado, nenhuma task toca em `schema.prisma`. ✓
- **Bug do total corrigido:** Task 3 (`buildOrderItems`) + Task 5 (`create` usa-o). ✓
- **Testes backend:** Tasks 1-4, 9 (helpers TDD + guard de rotas). FE verificação manual: Task 16. ✓

## Notas de risco

- `ModalEditOrder` cruza `order_items` (que têm `name`, não `product_id`) com produtos por **nome** para reconstruir o mapa inicial. Funciona enquanto os nomes forem únicos. Alternativa mais robusta (fora de âmbito do Lote 1): incluir `product_id` no `IOrderItem` da resposta. Anotar para o futuro.
- `PUT /order/:id` antigo mantém-se para retrocompatibilidade; o FE passa a usar `PATCH /:id/status`. Pode ser removido num lote futuro.
