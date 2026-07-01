# Lote 2 — Drawer de pagamento — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar ao admin um drawer de pagamento que agrupa os pedidos não-pagos de um telemóvel, deixa pagar linhas de produto (ou pedidos inteiros) por Cash/Online, calcula troco, regista cada pagamento e sincroniza em tempo real para admin e cliente.

**Architecture:** Backend Express + Prisma + Socket.IO: novo modelo `Payment` + `OrderItem.paid`/`payment_id` (migração Prisma); helpers puros (`computePayment`, `isOrderFullyPaid`, `buildPaymentGroup`) TDD; dois endpoints REST (`GET /order/:id/payment-group`, `POST /order/payment`) que marcam itens pagos, viram o pedido para `Paid` quando tudo pago, e emitem o evento socket existente `order_updated`. Frontend Next.js + shadcn/ui: `PaymentDrawer` (shadcn `sheet`) aberto por um botão "Pagar" no card, só para ADMIN.

**Tech Stack:** TypeScript, Express 4, Prisma 5 (PostgreSQL), Socket.IO 4, Zod, Jest + @swc/jest + Supertest (backend); Next.js 14, React, shadcn/ui, axios, @tanstack/react-query (frontend).

## Global Constraints

- **Assenta no Lote 1:** ambos os repos estão na branch `lote2-payment-drawer`, criada a partir de `lote1-admin-order-management`. Todo o código do Lote 1 (helpers, `OrderController`, `formatOrderForSocket`, componentes) já existe.
- **Backend route base:** `/order` (montado em `routes.ts` como `routes.use('/order', orderRouter)`). NÃO `/orders`.
- **Auth middleware:** `is(['ADMIN'])` de `@app/middlewares/ensureAuthenticated` para todos os endpoints novos. NÃO criar middleware novo.
- **Há alteração de schema Prisma** (novo modelo `Payment`, campos `OrderItem.paid`/`payment_id`, back-relation `User.payments`). Migração via `prisma migrate`.
- **Granularidade:** paga-se por **linha** (`OrderItem`). `OrderItem.paid` é booleano. Sem divisão por unidade.
- **Um pagamento cobre linhas de vários pedidos.** `Payment` não fica preso a um `order_id`; cada `OrderItem.payment_id` aponta para o `Payment` que o saldou.
- **amount** = `Σ price*quantity` das linhas pagas na ação. **Cash:** `received` obrigatório e `≥ amount`; `change = received - amount`. **Online:** `received`/`change` = `null`.
- **Pedido → `Paid`** quando **todas** as suas linhas ficam `paid`.
- **Telemóvel:** sempre mascarado no backend via `maskPhone` (2 primeiros + `•` + 3 últimos).
- **Bloquear edição:** `updateItems` (Lote 1) rejeita pedidos com alguma linha paga → `AppError('Não é possível editar um pedido com pagamentos')`.
- **Arredondamento monetário:** `amount` e `change` arredondados a 2 casas (`Math.round(n*100)/100`).
- **Sincronização:** todo o pagamento emite `order_updated` (evento existente) por cada pedido afetado, a `['admin', ...userSocketIds]`.
- **Path aliases backend:** `@app/*` → `src/app/*`, `@config/*` → `src/app/config/*`.
- **Validação:** Zod via `validateRequest` de `zod-express-middleware` (padrão de `validators/order.ts`).
- **Frontend acesso:** controlos novos só renderizam quando `session.data?.user.role === 'ADMIN'`.
- **Frontend verificação:** `npx tsc --noEmit` + `npx next build` limpos; screenshots via headless chrome (`/usr/bin/google-chrome`) num preview route temporário (apagar no fim).
- **Commits frequentes**, um por tarefa concluída. Package manager backend: **yarn**. Frontend: **npx**.

---

## File structure

**Backend (`jato-food-backend`):**
- Modify: `prisma/schema.prisma` — modelo `Payment`, `OrderItem.paid`/`payment_id`, `User.payments`.
- Create: `prisma/migrations/<ts>_add_payments_order_item_paid/` (via `prisma migrate dev`).
- Create: `src/app/utils/paymentHelpers.ts` — `round2`, `computePayment`, `isOrderFullyPaid`, `buildPaymentGroup`.
- Test: `src/__tests__/helpers/paymentHelpers.test.ts`.
- Modify: `src/app/utils/orderHelpers.ts` — `formatOrderForSocket` inclui `paid` por item; `RawOrderItem` ganha `paid`.
- Modify: `src/__tests__/helpers/orderHelpers.test.ts` — item raw ganha `paid`, expectativa inclui `paid`.
- Modify: `src/app/validators/order.ts` — `createPaymentValidator` + tipo `ICreatePayment`.
- Modify: `src/app/controllers/OrderController.ts` — `getPaymentGroup`, `createPayment`; guarda em `updateItems`.
- Modify: `src/app/routes/order.ts` — rotas novas.
- Modify: `src/__tests__/order.routes.test.ts` — guards 401 das rotas novas.

**Frontend (`jato-food`):**
- Modify: `src/service/order.ts` — `IOrderItem.paid`; tipos `IPaymentGroup*`; `getPaymentGroup`, `createPayment`.
- Add (shadcn): `src/components/ui/sheet.tsx`.
- Create: `src/components/PaymentDrawer.tsx`.
- Modify: `src/components/CartOrder.tsx` — botão "Pagar" (admin) + marca linhas pagas.

---

## PARTE A — BACKEND

### Task 1: Migração Prisma — `Payment` + `OrderItem.paid`

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<ts>_add_payments_order_item_paid/migration.sql` (gerado)

**Interfaces:**
- Produces: modelos Prisma `Payment` e campos `OrderItem.paid: Boolean`, `OrderItem.payment_id: String?`; cliente Prisma regenerado com estes tipos.

- [ ] **Step 1: Adicionar o modelo `Payment` ao `schema.prisma`**

No fim de `prisma/schema.prisma`, adicionar:

```prisma
model Payment {
  id       String  @id @default(cuid())
  user_id  String
  admin_id String?
  mode     TransactionMode
  amount   Float
  received Float?
  change   Float?

  created_at DateTime @default(now())
  updated_at DateTime @default(now()) @updatedAt

  user       User        @relation(fields: [user_id], references: [id])
  paid_items OrderItem[]

  @@map(name: "payments")
}
```

- [ ] **Step 2: Adicionar campos a `OrderItem`**

No modelo `OrderItem`, a seguir a `checked Boolean @default(false)`, adicionar:

```prisma
  paid       Boolean  @default(false)
  payment_id String?
```

E na secção de relações do `OrderItem` (junto a `product`/`order`), adicionar:

```prisma
  payment Payment? @relation(fields: [payment_id], references: [id])
```

- [ ] **Step 3: Adicionar back-relation ao `User`**

No modelo `User`, junto às outras relações (`Order Order[]`, etc.), adicionar:

```prisma
  payments Payment[]
```

- [ ] **Step 4: Gerar a migração e o cliente**

Run: `npx prisma migrate dev --name add_payments_order_item_paid`
Expected: cria `prisma/migrations/<ts>_add_payments_order_item_paid/migration.sql` e regenera o cliente Prisma.

> Se a base de dados **não** estiver acessível neste ambiente, correr em alternativa `npx prisma generate` (regenera os tipos do cliente para tsc/jest passarem) e criar a migração com `npx prisma migrate dev --name add_payments_order_item_paid` quando a DB estiver disponível. O gate obrigatório desta task é `npx prisma generate` + `yarn build` limpos; a pasta de migração deve ser cometida se tiver sido gerada.

- [ ] **Step 5: Build limpo**

Run: `yarn build`
Expected: sem erros de tipo (o cliente Prisma já conhece `Payment`, `OrderItem.paid`).

- [ ] **Step 6: Testes existentes continuam a passar**

Run: `yarn test`
Expected: PASS (helpers + smoke + guards do Lote 1).

- [ ] **Step 7: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(payment): schema Payment + OrderItem.paid (migração)"
```

---

### Task 2: `computePayment` helper (TDD)

**Files:**
- Create: `src/app/utils/paymentHelpers.ts`
- Test: `src/__tests__/helpers/paymentHelpers.test.ts`

**Interfaces:**
- Produces:
  - `round2(n: number): number` — arredonda a 2 casas.
  - `computePayment(items: {price:number; quantity:number}[], mode: 'Cash'|'Online', received?: number): { amount: number; change: number | null }` — `amount = Σ price*quantity` (2 casas); Cash exige `received ≥ amount` (senão `AppError`) e devolve `change`; Online devolve `change: null`.

- [ ] **Step 1: Escrever o teste a falhar**

`src/__tests__/helpers/paymentHelpers.test.ts`:

```ts
import { computePayment } from '@app/utils/paymentHelpers';

describe('computePayment', () => {
  const items = [
    { price: 10, quantity: 2 },
    { price: 2.5, quantity: 3 },
  ];

  it('Cash: calcula amount e troco', () => {
    const out = computePayment(items, 'Cash', 50);
    expect(out.amount).toBe(27.5);
    expect(out.change).toBe(22.5);
  });

  it('Cash: recebido insuficiente lança erro', () => {
    expect(() => computePayment(items, 'Cash', 10)).toThrow(
      'Dinheiro recebido insuficiente'
    );
  });

  it('Cash sem recebido lança erro', () => {
    expect(() => computePayment(items, 'Cash')).toThrow(
      'Dinheiro recebido insuficiente'
    );
  });

  it('Online: change é null e ignora recebido', () => {
    const out = computePayment(items, 'Online');
    expect(out.amount).toBe(27.5);
    expect(out.change).toBeNull();
  });
});
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test paymentHelpers`
Expected: FAIL ("computePayment is not a function" / módulo não existe).

- [ ] **Step 3: Implementar `round2` + `computePayment`**

`src/app/utils/paymentHelpers.ts`:

```ts
import AppError from '@app/errors/AppError';

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function computePayment(
  items: { price: number; quantity: number }[],
  mode: 'Cash' | 'Online',
  received?: number
): { amount: number; change: number | null } {
  const amount = round2(
    items.reduce((acc, it) => acc + it.price * it.quantity, 0)
  );

  if (mode === 'Cash') {
    if (received === undefined || received < amount) {
      throw new AppError('Dinheiro recebido insuficiente');
    }
    return { amount, change: round2(received - amount) };
  }

  return { amount, change: null };
}
```

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test paymentHelpers`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/paymentHelpers.ts src/__tests__/helpers/paymentHelpers.test.ts
git commit -m "feat(payment): helper computePayment (TDD)"
```

---

### Task 3: `isOrderFullyPaid` helper (TDD)

**Files:**
- Modify: `src/app/utils/paymentHelpers.ts`
- Test: `src/__tests__/helpers/paymentHelpers.test.ts` (adicionar describe)

**Interfaces:**
- Produces: `isOrderFullyPaid(items: {paid:boolean}[]): boolean` — `true` sse houver itens e **todos** estiverem `paid`; `false` se vazio ou algum não pago.

- [ ] **Step 1: Escrever o teste a falhar**

Adicionar a `src/__tests__/helpers/paymentHelpers.test.ts`:

```ts
import { isOrderFullyPaid } from '@app/utils/paymentHelpers';

describe('isOrderFullyPaid', () => {
  it('todos pagos → true', () => {
    expect(isOrderFullyPaid([{ paid: true }, { paid: true }])).toBe(true);
  });

  it('algum por pagar → false', () => {
    expect(isOrderFullyPaid([{ paid: true }, { paid: false }])).toBe(false);
  });

  it('sem itens → false', () => {
    expect(isOrderFullyPaid([])).toBe(false);
  });
});
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test paymentHelpers`
Expected: FAIL ("isOrderFullyPaid is not a function").

- [ ] **Step 3: Implementar**

Adicionar a `src/app/utils/paymentHelpers.ts`:

```ts
export function isOrderFullyPaid(items: { paid: boolean }[]): boolean {
  return items.length > 0 && items.every((it) => it.paid);
}
```

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test paymentHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/paymentHelpers.ts src/__tests__/helpers/paymentHelpers.test.ts
git commit -m "feat(payment): helper isOrderFullyPaid (TDD)"
```

---

### Task 4: `buildPaymentGroup` helper (TDD)

**Files:**
- Modify: `src/app/utils/paymentHelpers.ts`
- Test: `src/__tests__/helpers/paymentHelpers.test.ts` (adicionar describe)

**Interfaces:**
- Consumes: `maskPhone` de `@app/utils/orderHelpers`, `round2`.
- Produces:
  `buildPaymentGroup(orders, phone)` onde `orders` são pedidos com include `table:{number}` e `order_items: [{id, price, quantity, paid, product:{name}}]`. Devolve
  `{ phone_number: string(mascarado); outstanding_total: number; orders: [{id, order_number, table:number, status, items:[{id,name,price,quantity,paid}]}] }`.
  **Só inclui pedidos com ≥1 linha por pagar**; `outstanding_total` = Σ das linhas **não** pagas.

- [ ] **Step 1: Escrever o teste a falhar**

Adicionar a `src/__tests__/helpers/paymentHelpers.test.ts`:

```ts
import { buildPaymentGroup } from '@app/utils/paymentHelpers';

describe('buildPaymentGroup', () => {
  const orders = [
    {
      id: 'o1',
      order_number: 1,
      status: 'Preparing',
      table: { number: 7 },
      order_items: [
        { id: 'i1', price: 10, quantity: 2, paid: false, product: { name: 'Burger' } },
        { id: 'i2', price: 2.5, quantity: 2, paid: true, product: { name: 'Bebida' } },
      ],
    },
    {
      id: 'o2',
      order_number: 2,
      status: 'Paid',
      table: { number: 3 },
      order_items: [
        { id: 'i3', price: 5, quantity: 1, paid: true, product: { name: 'Gelado' } },
      ],
    },
  ];

  it('mascara telemóvel, exclui pedidos totalmente pagos e soma só o que falta', () => {
    const group = buildPaymentGroup(orders as any, '912345789');
    expect(group.phone_number).toBe('91••••789');
    expect(group.outstanding_total).toBe(20); // só i1 (10*2); i2 pago; o2 excluído
    expect(group.orders).toHaveLength(1);
    expect(group.orders[0].id).toBe('o1');
    expect(group.orders[0].table).toBe(7);
    expect(group.orders[0].items).toEqual([
      { id: 'i1', name: 'Burger', price: 10, quantity: 2, paid: false },
      { id: 'i2', name: 'Bebida', price: 2.5, quantity: 2, paid: true },
    ]);
  });
});
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test paymentHelpers`
Expected: FAIL ("buildPaymentGroup is not a function").

- [ ] **Step 3: Implementar**

Adicionar a `src/app/utils/paymentHelpers.ts` (o import de `maskPhone` vai no topo do ficheiro):

```ts
import { maskPhone } from '@app/utils/orderHelpers';

interface GroupRawItem {
  id: string;
  price: number;
  quantity: number;
  paid: boolean;
  product: { name: string };
}

interface GroupRawOrder {
  id: string;
  order_number: number;
  status: string;
  table: { number: number };
  order_items: GroupRawItem[];
}

export function buildPaymentGroup(
  orders: GroupRawOrder[],
  phone: string | null | undefined
) {
  const activeOrders = orders.filter((o) =>
    o.order_items.some((it) => !it.paid)
  );

  const outstanding_total = round2(
    activeOrders.reduce(
      (acc, o) =>
        acc +
        o.order_items
          .filter((it) => !it.paid)
          .reduce((s, it) => s + it.price * it.quantity, 0),
      0
    )
  );

  return {
    phone_number: maskPhone(phone),
    outstanding_total,
    orders: activeOrders.map((o) => ({
      id: o.id,
      order_number: o.order_number,
      table: o.table.number,
      status: o.status,
      items: o.order_items.map((it) => ({
        id: it.id,
        name: it.product.name,
        price: it.price,
        quantity: it.quantity,
        paid: it.paid,
      })),
    })),
  };
}
```

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test paymentHelpers`
Expected: PASS (todos os describes).

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/paymentHelpers.ts src/__tests__/helpers/paymentHelpers.test.ts
git commit -m "feat(payment): helper buildPaymentGroup (TDD)"
```

---

### Task 5: `formatOrderForSocket` inclui `paid` (TDD)

**Files:**
- Modify: `src/app/utils/orderHelpers.ts`
- Modify: `src/__tests__/helpers/orderHelpers.test.ts`

**Interfaces:**
- Produces: cada `order_item` devolvido por `formatOrderForSocket` ganha `paid: boolean`.

- [ ] **Step 1: Atualizar o teste existente**

Em `src/__tests__/helpers/orderHelpers.test.ts`, no `describe('formatOrderForSocket', ...)`, no objeto `raw.order_items[0]` adicionar `paid: true`, e na expectativa de `out.order_items` incluir `paid: true`:

```ts
// no item raw:
{
  id: 'i1',
  price: 10,
  quantity: 2,
  checked: false,
  paid: true,
  product: { name: 'Burger' },
},
// na expectativa:
expect(out.order_items).toEqual([
  { id: 'i1', name: 'Burger', price: 10, quantity: 2, checked: false, paid: true },
]);
```

- [ ] **Step 2: Correr e confirmar que falha**

Run: `yarn test orderHelpers`
Expected: FAIL (a saída não tem `paid`).

- [ ] **Step 3: Implementar**

Em `src/app/utils/orderHelpers.ts`:
1. Na interface `RawOrderItem`, adicionar `paid: boolean;`.
2. No `order_items.map(...)` de `formatOrderForSocket`, adicionar `paid: item.paid,` ao objeto devolvido.

- [ ] **Step 4: Correr e confirmar que passa**

Run: `yarn test orderHelpers`
Expected: PASS.

- [ ] **Step 5: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 6: Commit**

```bash
git add src/app/utils/orderHelpers.ts src/__tests__/helpers/orderHelpers.test.ts
git commit -m "feat(payment): formatOrderForSocket inclui paid por item (TDD)"
```

---

### Task 6: Validador Zod para o pagamento

**Files:**
- Modify: `src/app/validators/order.ts`

**Interfaces:**
- Produces: `createPaymentValidator` (middleware) e tipo `ICreatePayment` = `{ order_item_ids: string[]; mode: 'Cash'|'Online'; received?: number }`.

- [ ] **Step 1: Adicionar schema, tipo e validador**

Em `src/app/validators/order.ts`, adicionar (junto aos outros schemas):

```ts
const createPaymentSchema = z.object({
  order_item_ids: z
    .array(z.string().min(1))
    .min(1, 'Nenhum item selecionado'),
  mode: z.enum(['Cash', 'Online']),
  received: z.number().nonnegative().optional(),
});

export type ICreatePayment = z.infer<typeof createPaymentSchema>;

export const createPaymentValidator = validateRequest({
  body: createPaymentSchema,
});
```

- [ ] **Step 2: Build limpo**

Run: `yarn build`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/app/validators/order.ts
git commit -m "feat(payment): validador Zod createPayment"
```

---

### Task 7: `getPaymentGroup` — controller + rota

**Files:**
- Modify: `src/app/controllers/OrderController.ts`
- Modify: `src/app/routes/order.ts`

**Interfaces:**
- Consumes: `buildPaymentGroup` de `@app/utils/paymentHelpers`.
- Produces: método `getPaymentGroup(req, res)`; rota `GET /order/:id/payment-group` (`is(['ADMIN'])`).

- [ ] **Step 1: Import**

No topo de `src/app/controllers/OrderController.ts`, adicionar:

```ts
import {
  buildPaymentGroup,
  computePayment,
} from '@app/utils/paymentHelpers';
```

(`computePayment` será usado na Task 8; importar já evita um segundo diff.)

- [ ] **Step 2: Implementar `getPaymentGroup`** (adicionar como método da classe, antes de `update`)

```ts
async getPaymentGroup(req: Request, res: Response) {
  const { id } = req.params;

  const order = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: { user: { select: { phone_number: true } } },
  });

  const orders = await prisma.order.findMany({
    where: { user_id: order.user_id },
    include: {
      table: true,
      order_items: { include: { product: true } },
    },
    orderBy: { created_at: 'asc' },
  });

  const group = buildPaymentGroup(orders as any, order.user.phone_number);

  return res.json(group);
}
```

- [ ] **Step 3: Adicionar a rota**

Em `src/app/routes/order.ts`, antes de `orderRouter.put('/:id', ...)`, adicionar:

```ts
orderRouter.get(
  '/:id/payment-group',
  is(['ADMIN']),
  orderController.getPaymentGroup
);
```

- [ ] **Step 4: Build limpo + testes**

Run: `yarn build && yarn test`
Expected: build sem erros; testes continuam a passar.

- [ ] **Step 5: Commit**

```bash
git add src/app/controllers/OrderController.ts src/app/routes/order.ts
git commit -m "feat(payment): getPaymentGroup — grupo por telemóvel"
```

---

### Task 8: `createPayment` — controller + rota + teste de guarda

**Files:**
- Modify: `src/app/controllers/OrderController.ts`
- Modify: `src/app/routes/order.ts`
- Modify: `src/__tests__/order.routes.test.ts`

**Interfaces:**
- Consumes: `computePayment`, `formatOrderForSocket`, `updateOrderSocket`, `ICreatePayment`.
- Produces: método `createPayment(req, res)`; rota `POST /order/payment` (`is(['ADMIN'])` + `createPaymentValidator`).

- [ ] **Step 1: Import do tipo**

Atualizar o import de `@app/validators/order` no topo do controller para incluir `ICreatePayment`:

```ts
import {
  ICreateOrderAdmin,
  IUpdateOrderItems,
  IUpdateOrderStatus,
  ICreatePayment,
} from '@app/validators/order';
```

- [ ] **Step 2: Implementar `createPayment`** (adicionar como método da classe, antes de `update`)

```ts
async createPayment(req: Request, res: Response) {
  const { order_item_ids, mode, received } = req.body as ICreatePayment;
  const admin_id = req.user.id;

  const items = await prisma.orderItem.findMany({
    where: { id: { in: order_item_ids } },
  });

  if (items.length === 0) throw new AppError('Nenhum item selecionado');
  if (items.some((it) => it.paid)) {
    throw new AppError('Há itens já pagos na seleção');
  }

  const orderIds = [...new Set(items.map((it) => it.order_id))];
  const orders = await prisma.order.findMany({
    where: { id: { in: orderIds } },
  });

  const userIds = [...new Set(orders.map((o) => o.user_id))];
  if (userIds.length !== 1) {
    throw new AppError('Os itens pertencem a clientes diferentes');
  }
  const user_id = userIds[0];

  const { amount, change } = computePayment(items, mode, received);

  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.create({
      data: {
        user_id,
        admin_id,
        mode,
        amount,
        received: mode === 'Cash' ? received : null,
        change,
      },
    });

    await tx.orderItem.updateMany({
      where: { id: { in: order_item_ids } },
      data: { paid: true, payment_id: payment.id },
    });

    for (const orderId of orderIds) {
      const remaining = await tx.orderItem.count({
        where: { order_id: orderId, paid: false },
      });
      if (remaining === 0) {
        await tx.order.update({
          where: { id: orderId },
          data: { status: 'Paid' },
        });
      }
    }
  });

  for (const orderId of orderIds) {
    const updated = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    await updateOrderSocket({
      user_id: updated.user_id,
      order: formatOrderForSocket(updated as any) as any,
    });
  }

  return res.json({ amount, change });
}
```

- [ ] **Step 3: Adicionar a rota**

Em `src/app/routes/order.ts`, adicionar o import do validador e a rota. No import existente de `@app/validators/order`, acrescentar `createPaymentValidator`. Depois, antes de `orderRouter.put('/:id', ...)`:

```ts
orderRouter.post(
  '/payment',
  is(['ADMIN']),
  createPaymentValidator,
  orderController.createPayment
);
```

- [ ] **Step 4: Teste de guarda (401 sem token)**

Adicionar a `src/__tests__/order.routes.test.ts`, dentro do `describe`:

```ts
it('GET /order/:id/payment-group sem token → 401', async () => {
  const res = await request(app).get('/order/abc/payment-group');
  expect(res.status).toBe(401);
});

it('POST /order/payment sem token → 401', async () => {
  const res = await request(app)
    .post('/order/payment')
    .send({ order_item_ids: ['x'], mode: 'Cash', received: 10 });
  expect(res.status).toBe(401);
});
```

- [ ] **Step 5: Testes + build**

Run: `yarn test && yarn build`
Expected: PASS (todos os testes, incl. os 2 novos guards); build sem erros.

- [ ] **Step 6: Commit**

```bash
git add src/app/controllers/OrderController.ts src/app/routes/order.ts src/__tests__/order.routes.test.ts
git commit -m "feat(payment): createPayment + rota POST /order/payment"
```

---

### Task 9: Bloquear `updateItems` em pedidos com pagamentos

**Files:**
- Modify: `src/app/controllers/OrderController.ts`

**Interfaces:**
- Produces: `updateItems` lança `AppError('Não é possível editar um pedido com pagamentos')` se o pedido tiver alguma `OrderItem.paid`.

- [ ] **Step 1: Adicionar a guarda**

Em `updateItems`, logo a seguir ao bloco existente que verifica `existing.status === 'Paid'`, adicionar:

```ts
const paidItems = await prisma.orderItem.count({
  where: { order_id: id, paid: true },
});
if (paidItems > 0) {
  throw new AppError('Não é possível editar um pedido com pagamentos');
}
```

- [ ] **Step 2: Build + testes**

Run: `yarn build && yarn test`
Expected: sem erros; todos os testes passam.

- [ ] **Step 3: Commit**

```bash
git add src/app/controllers/OrderController.ts
git commit -m "feat(payment): bloquear edição de itens em pedidos com pagamentos"
```

---

## PARTE B — FRONTEND

> Trabalhar em `jato-food`, branch `lote2-payment-drawer` (criada a partir de `lote1-admin-order-management`). Verificação por `npx tsc --noEmit` / `npx next build` + screenshot.

### Task 10: Serviços de pagamento + `paid` no item

**Files:**
- Modify: `src/service/order.ts`

**Interfaces:**
- Produces:
  - `IOrderItem` ganha `paid: boolean`.
  - `IPaymentGroupItem`, `IPaymentGroupOrder`, `IPaymentGroup`.
  - `getPaymentGroup(orderId: string): Promise<IPaymentGroup>`.
  - `createPayment(data: { order_item_ids: string[]; mode: 'Cash'|'Online'; received?: number }): Promise<{ amount: number; change: number | null }>`.

- [ ] **Step 1: Adicionar `paid` ao `IOrderItem`**

Em `src/service/order.ts`, no `interface IOrderItem`, adicionar `paid: boolean;` (a seguir a `checked: boolean;`).

- [ ] **Step 2: Adicionar tipos e serviços de pagamento**

No fim de `src/service/order.ts`:

```ts
export interface IPaymentGroupItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
  paid: boolean;
}

export interface IPaymentGroupOrder {
  id: string;
  order_number: number;
  table: number;
  status: OrderStatus;
  items: IPaymentGroupItem[];
}

export interface IPaymentGroup {
  phone_number: string;
  outstanding_total: number;
  orders: IPaymentGroupOrder[];
}

export const getPaymentGroup = async (
  orderId: string
): Promise<IPaymentGroup> => {
  const response = await api.get<IPaymentGroup>(
    `/order/${orderId}/payment-group`
  );
  return response.data;
};

export const createPayment = async (data: {
  order_item_ids: string[];
  mode: 'Cash' | 'Online';
  received?: number;
}): Promise<{ amount: number; change: number | null }> => {
  const response = await api.post<{ amount: number; change: number | null }>(
    '/order/payment',
    data
  );
  return response.data;
};
```

- [ ] **Step 3: Typecheck**

Run (em `jato-food`): `npx tsc --noEmit`
Expected: pode acusar `paid` em falta onde se constroem `IOrderItem` à mão. Os itens vêm do backend (sockets/fetch), por isso normalmente não há construção manual. Se acusar num literal, adicionar `paid: false` (ou o valor correto). Se limpo, prosseguir.

- [ ] **Step 4: Commit**

```bash
git add src/service/order.ts
git commit -m "feat(payment): serviços getPaymentGroup/createPayment + paid no item"
```

---

### Task 11: shadcn `sheet` + `PaymentDrawer`

**Files:**
- Add: `src/components/ui/sheet.tsx`
- Create: `src/components/PaymentDrawer.tsx`

**Interfaces:**
- Consumes: `getPaymentGroup`, `createPayment`, `Orders` (de `./Order`).
- Produces: `PaymentDrawer({ order }: { order: Orders })` — botão-trigger "Pagar" + sheet autocontido.

- [ ] **Step 1: Adicionar o componente shadcn**

```bash
cd /home/ricardo/Desktop/JATO/jato-food
npx shadcn@latest add sheet
```

(Aceitar defaults. Confirmar que cria `src/components/ui/sheet.tsx`. Se adicionar deps, incluí-las no commit.)

- [ ] **Step 2: Criar `PaymentDrawer.tsx`**

```tsx
'use client';

import { useMemo, useState } from 'react';
import { CreditCard, Loader, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';

import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { createPayment, getPaymentGroup } from '@/service/order';
import { Orders } from './Order';

interface Props {
  order: Orders;
}

export const PaymentDrawer = ({ order }: Props) => {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'Cash' | 'Online'>('Cash');
  const [received, setReceived] = useState('');
  const [saving, setSaving] = useState(false);

  const {
    data: group,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['/payment-group', order.id],
    queryFn: () => getPaymentGroup(order.id),
    enabled: open,
  });

  const unpaidItems = useMemo(() => {
    const map = new Map<string, { price: number; quantity: number }>();
    group?.orders.forEach((o) =>
      o.items.forEach((it) => {
        if (!it.paid) map.set(it.id, { price: it.price, quantity: it.quantity });
      })
    );
    return map;
  }, [group]);

  const total = useMemo(() => {
    let t = 0;
    selected.forEach((id) => {
      const it = unpaidItems.get(id);
      if (it) t += it.price * it.quantity;
    });
    return Math.round(t * 100) / 100;
  }, [selected, unpaidItems]);

  const change =
    mode === 'Cash' && received !== ''
      ? Math.round((Number(received) - total) * 100) / 100
      : null;

  function toggleItem(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleOrder(ids: string[], allSelected: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  async function handlePay() {
    if (selected.size === 0) return toast.warning('Seleciona itens para pagar');
    if (mode === 'Cash' && (received === '' || Number(received) < total)) {
      return toast.warning('Dinheiro recebido insuficiente');
    }
    setSaving(true);
    try {
      const res = await createPayment({
        order_item_ids: [...selected],
        mode,
        received: mode === 'Cash' ? Number(received) : undefined,
      });
      toast.success(
        res.change ? `Pago. Troco: ${res.change}€` : 'Pagamento registado'
      );
      setSelected(new Set());
      setReceived('');
      await refetch();
    } catch {
      toast.error('Não foi possível registar o pagamento');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          title="Pagar"
          className="text-charcoal/50 transition-colors hover:text-flame"
        >
          <Wallet className="h-4 w-4" />
        </button>
      </SheetTrigger>
      <SheetContent className="flex w-full flex-col overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-display">
            Pagamento · {group?.phone_number ?? ''}
          </SheetTitle>
        </SheetHeader>

        {isLoading ? (
          <Loader className="mt-6 h-6 w-6 animate-spin text-flame" />
        ) : (
          <div className="mt-4 flex-1 space-y-4">
            {group?.orders.map((o) => {
              const unpaid = o.items.filter((it) => !it.paid);
              const ids = unpaid.map((it) => it.id);
              const allSelected =
                ids.length > 0 && ids.every((id) => selected.has(id));
              return (
                <div
                  key={o.id}
                  className="rounded-xl border border-charcoal/10 p-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-charcoal">
                      #{o.order_number} · Mesa {o.table}
                    </p>
                    {ids.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleOrder(ids, allSelected)}
                        className="text-xs font-semibold text-flame"
                      >
                        {allSelected ? 'Desmarcar' : 'Pagar pedido'}
                      </button>
                    )}
                  </div>
                  <div className="mt-2 space-y-1">
                    {o.items.map((it) => (
                      <label
                        key={it.id}
                        className={cn(
                          'flex items-center gap-2 text-sm',
                          it.paid && 'text-charcoal/40 line-through'
                        )}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-flame"
                          disabled={it.paid}
                          checked={it.paid || selected.has(it.id)}
                          onChange={() => toggleItem(it.id)}
                        />
                        <span className="flex-1">
                          {it.name} x{it.quantity}
                        </span>
                        <span>
                          {it.paid
                            ? 'pago'
                            : `${(it.price * it.quantity).toFixed(2)}€`}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('Cash')}
                className={cn(
                  'flex-1 rounded-full border-2 py-2 text-sm font-semibold',
                  mode === 'Cash'
                    ? 'border-flame text-flame'
                    : 'border-charcoal/10 text-charcoal/60'
                )}
              >
                <Wallet className="mr-1 inline h-4 w-4" />
                Dinheiro
              </button>
              <button
                type="button"
                onClick={() => setMode('Online')}
                className={cn(
                  'flex-1 rounded-full border-2 py-2 text-sm font-semibold',
                  mode === 'Online'
                    ? 'border-flame text-flame'
                    : 'border-charcoal/10 text-charcoal/60'
                )}
              >
                <CreditCard className="mr-1 inline h-4 w-4" />
                Online
              </button>
            </div>

            {mode === 'Cash' && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-charcoal/70">Recebido</span>
                <input
                  type="number"
                  value={received}
                  onChange={(e) => setReceived(e.target.value)}
                  className="w-28 rounded-lg border border-charcoal/15 px-2 py-1 text-right"
                />
              </div>
            )}

            <div className="flex items-center justify-between font-display font-bold text-charcoal">
              <span>
                A pagar: <span className="text-flame">{total.toFixed(2)}€</span>
              </span>
              {change !== null && (
                <span className="text-sm">
                  Troco: {change < 0 ? '—' : `${change.toFixed(2)}€`}
                </span>
              )}
            </div>

            <button
              onClick={handlePay}
              disabled={saving || selected.size === 0}
              className="jato-flame w-full rounded-full py-2.5 font-semibold text-white disabled:opacity-60"
            >
              Registar pagamento
            </button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
};
```

- [ ] **Step 3: Typecheck + build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos.

- [ ] **Step 4: Commit**

```bash
git add src/components/ui/sheet.tsx src/components/PaymentDrawer.tsx components.json
git commit -m "feat(payment): PaymentDrawer + shadcn sheet"
```

---

### Task 12: Integrar botão "Pagar" no `CartOrder` + marcar linhas pagas

**Files:**
- Modify: `src/components/CartOrder.tsx`

**Interfaces:**
- Consumes: `PaymentDrawer`.
- Produces: card admin mostra `PaymentDrawer` (botão "Pagar") quando o pedido não está `Paid`; cada linha `paid` fica marcada.

- [ ] **Step 1: Import**

Em `src/components/CartOrder.tsx`, adicionar:

```tsx
import { PaymentDrawer } from './PaymentDrawer';
```

- [ ] **Step 2: Marcar linhas pagas**

No `<p>` que mostra o nome do item (`{order_item.name}`), estender o `cn(...)` para também riscar quando pago:

```tsx
<p
  className={cn(
    'flex-1',
    (order_item.checked || order_item.paid) &&
      'text-charcoal/40 line-through'
  )}
>
  {order_item.name}
</p>
```

E no preço/quantidade da linha, opcionalmente, a seguir a `Qtd: {order_item.quantity}`, mostrar um selo quando pago (dentro da mesma `div` da linha, no fim):

```tsx
{order_item.paid && (
  <span className="ml-2 rounded-full bg-status-paid/10 px-2 text-xs font-semibold text-status-paid">
    pago
  </span>
)}
```

- [ ] **Step 3: Adicionar o botão "Pagar" na barra de ações admin**

Na barra inferior, junto ao `ModalEditOrder` (dentro do bloco `isAdmin`), adicionar o `PaymentDrawer` — visível quando o pedido não está totalmente pago:

```tsx
{isAdmin && data.status !== 'Paid' && <ModalEditOrder order={data} />}
{isAdmin && data.status !== 'Paid' && <PaymentDrawer order={data} />}
```

- [ ] **Step 4: Typecheck + build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos.

- [ ] **Step 5: Commit**

```bash
git add src/components/CartOrder.tsx
git commit -m "feat(payment): botão Pagar no card + linhas pagas marcadas"
```

---

### Task 13: Verificação visual (preview temporário) + limpeza

**Files:**
- Create (temp): `src/app/pay-preview/page.tsx`
- Delete no fim.

- [ ] **Step 1: Criar preview estático dos controlos de pagamento**

`src/app/pay-preview/page.tsx` — página `'use client'` que monta, dentro de um cartão charcoal/cream, uma réplica visual do conteúdo do `SheetContent` do `PaymentDrawer` com dados fictícios (2 pedidos, algumas linhas pagas, toggle Cash/Online, campo recebido, total + troco, botão "Registar pagamento"). Objetivo: só screenshot dos controlos novos no visual flame/charcoal (não é preciso montar o Sheet real nem sessão).

- [ ] **Step 2: Arrancar dev e screenshot**

```bash
cd /home/ricardo/Desktop/JATO/jato-food
npx next dev -p 3143 &
# esperar "Ready" (poll: curl -s http://localhost:3143/pay-preview), depois:
google-chrome --headless=new --no-sandbox --window-size=1200,900 \
  --screenshot=/home/ricardo/Desktop/JATO/jato-food/.superpowers/sdd/lote2-preview.png \
  http://localhost:3143/pay-preview
```

Expected: PNG não-trivial mostrando lista de itens (com "pago"), toggle de modo, recebido/troco e o botão de pagamento. Parar o `next dev` no fim.

- [ ] **Step 3: Apagar o preview**

```bash
rm -rf src/app/pay-preview
```

- [ ] **Step 4: Build final limpo**

Run: `npx next build`
Expected: sem a rota `pay-preview`, sem erros.

- [ ] **Step 5: Confirmar árvore limpa**

```bash
git status   # não deve restar pay-preview
```

---

## Self-review (cobertura do spec)

- **Agrupar por telemóvel:** Task 4 (`buildPaymentGroup`) + Task 7 (`getPaymentGroup`) + Task 11 (drawer). ✓
- **Pagar linhas / pedidos inteiros:** Task 8 (`createPayment` por `order_item_ids`) + Task 11 (seleção por item / "pagar pedido"). ✓
- **Modo Cash/Online + troco:** Task 2 (`computePayment`) + Task 8 (persiste `mode`/`received`/`change`) + Task 11 (UI). ✓
- **Registo persistido (`Payment`):** Task 1 (schema) + Task 8. ✓
- **Pedido → `Paid` quando tudo pago:** Task 8 (loop `remaining === 0`). ✓
- **Estado `paid` visível (admin+cliente):** Task 5 (`formatOrderForSocket` inclui `paid`) + Task 10 (tipo) + Task 12 (marca linhas). ✓
- **Sincronização em tempo real:** Task 8 emite `order_updated` por pedido afetado (handler do Lote 1 já substitui o pedido inteiro). ✓
- **Bloquear edição com pagamentos:** Task 9. ✓
- **Só ADMIN:** rotas `is(['ADMIN'])` (Tasks 7/8) + guards 401 (Task 8); FE `role==='ADMIN'` (Task 12). ✓
- **Sem gateway real:** Online só regista modo (Task 8). ✓
- **Testes backend:** Tasks 2-5 (helpers TDD) + Task 8 (guards). FE: Task 13 (visual). ✓

## Notas de risco

- **Float em euros:** `computePayment`/`buildPaymentGroup` arredondam a 2 casas; os totais do Lote 1 (`Order.total`) continuam em float não arredondado — divergências de cêntimos possíveis mas sem impacto no fluxo de pagamento (o `amount` é recalculado das linhas selecionadas).
- **Grupo por `user_id`:** o grupo junta todos os pedidos do mesmo utilizador (telemóvel). Um cliente com muitos pedidos históricos não-pagos verá todos — aceitável para o caso de restaurante; filtrar por janela temporal fica para futuro se necessário.
- **`order_number`/orphan user:** notas herdadas do Lote 1 mantêm-se (fora de âmbito).
- **Modelo `Transaction` legado:** continua por usar; substituído por `Payment`. Remoção fica para limpeza futura.
