# Lote 3 — Dashboard financeiro — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar ao admin um dashboard financeiro que agrega os pagamentos (modelo `Payment` do Lote 2) em KPIs de receita, gráfico temporal, relatório por produto (vendidos e não vendidos), breakdowns por mesa/admin, fecho de gaveta e exportação CSV/PDF, com filtro de período e atualização em tempo real.

**Architecture:** Backend Express expõe um único endpoint `GET /finance/summary?from&to` num `FinanceController` + router `/finance`; toda a agregação vive em helpers puros TDD (`src/app/utils/financeHelpers.ts`). O frontend Next.js tem uma página `/admin/finance` que consome o endpoint via `service/finance.ts`, atualiza ao receber o socket `payment_created` e exporta CSV + PDF (print). Aproveita-se para remover o modelo legado `Transaction`.

**Tech Stack:** Backend — Express, Prisma, Socket.IO, Zod, Jest + Supertest, `date-fns` + `date-fns-tz` (novas). Frontend — Next.js 14, shadcn/ui (`chart` novo → recharts), `date-fns`, `socket.io-client`, `sonner`, axios.

## Global Constraints

- **Repos/branches:** backend `jato-food-backend`, branch `lote3-financial-dashboard` (já criada). Frontend `jato-food`, criar branch `lote3-financial-dashboard` (Task 10).
- **Fonte de verdade financeira:** o modelo `Payment` (`amount`, `mode`, `received`, `change`, `admin_id`, `user_id`, `created_at`, `paid_items[]`). Nunca recalcular valores no cliente.
- **Base do relatório de produtos/mesa:** itens pagos (`Payment.paid_items`), para reconciliar com a receita.
- **Timezone:** limites de dia em `Europe/Lisbon` (constante `TZ = 'Europe/Lisbon'`).
- **Contrato de datas:** `from`/`to` são strings `yyyy-MM-dd` (opcionais). `from` = início desse dia (Lisbon); `to` = fim desse dia (exclusivo = início do dia seguinte, Lisbon). Sem `from`/`to` → hoje.
- **Invariante de reconciliação (testar):** `Σ products[].revenue == kpis.revenue == kpis.cash.amount + kpis.online.amount == Σ byTable[].revenue`; e `cashDrawer.received − cashDrawer.change == cashDrawer.expected == kpis.cash.amount`.
- **Arredondamento monetário:** usar `round2` (reutilizar `round2` de `paymentHelpers.ts`) em todos os totais monetários.
- **Auth:** todas as rotas novas `is(['ADMIN'])`.
- **Backend testes:** `yarn test` (Jest, `--runInBand`). Aliases `@app/*`, `@config/*`.
- **Frontend verificação:** não há test runner — cada tarefa frontend termina com `npx tsc --noEmit` limpo; a última tarefa corre também `npx next build` e tira screenshot de um preview temporário (apagado no fim), como no Lote 1/2.

---

## Task 1: Remover modelo legado `Transaction`

**Files:**
- Modify: `prisma/schema.prisma` (enum `TransactionStatus`; `User.Transaction`; `Order.transactions`; `model Transaction`)
- Modify: `prisma/seeds/orders.ts`
- Create: `prisma/migrations/<timestamp>_remove_legacy_transaction/migration.sql` (gerado pelo Prisma)

**Interfaces:**
- Consumes: nada.
- Produces: schema sem `Transaction`/`TransactionStatus`; mantém o enum `TransactionMode` (usado por `Payment`).

- [ ] **Step 1: Confirmar que nenhum código de runtime usa `Transaction`**

Run: `grep -rn "Transaction\b" src` (deve devolver **apenas** ocorrências de `TransactionMode`, nenhuma de `Transaction`/`TransactionStatus`).
Expected: sem resultados de `Transaction`/`TransactionStatus` em `src/`. (As únicas referências fora de `src/` são `prisma/seeds/orders.ts`, tratado neste task.)

- [ ] **Step 2: Remover o enum `TransactionStatus` do schema**

Em `prisma/schema.prisma`, apagar este bloco (mantém `TransactionMode` logo acima):

```prisma
enum TransactionStatus {
  Cancelled
  Failed
  Pending
  Rejected
  Success
}
```

- [ ] **Step 3: Remover as back-relations `Transaction` de `User` e `Order`**

Em `model User`, apagar a linha:

```prisma
  Transaction Transaction[]
```

Em `model Order`, apagar a linha:

```prisma
  transactions Transaction[]
```

- [ ] **Step 4: Remover o `model Transaction`**

Apagar o bloco inteiro:

```prisma
model Transaction {
  id       String @id @default(cuid())
  user_id  String
  order_id String

  mode   TransactionMode
  status TransactionStatus @default(Pending)

  created_at DateTime @default(now())
  updated_at DateTime @default(now()) @updatedAt

  user  User  @relation(fields: [user_id], references: [id])
  order Order @relation(fields: [order_id], references: [id])

  @@map(name: "transactions")
}
```

- [ ] **Step 5: Limpar o seed `prisma/seeds/orders.ts`**

Substituir o import do topo:

```ts
import {
  OrderStatus,
  Prisma,
  PrismaClient,
  Products,
  Tables,
  TransactionMode,
  TransactionStatus,
  User,
} from '@prisma/client';
```

por:

```ts
import {
  OrderStatus,
  Prisma,
  PrismaClient,
  Products,
  Tables,
  User,
} from '@prisma/client';
```

Apagar as duas constantes:

```ts
const TRANSACTION_MODES: TransactionMode[] = ['Cash', 'Online'];
const TRANSACTION_STATUSES: TransactionStatus[] = ['Pending', 'Success'];
```

Alterar o `console.log('Orders + OrderItems + Transactions');` para:

```ts
  console.log('Orders + OrderItems');
```

No `prisma.order.create`, remover o bloco `transactions`:

```ts
        order_items: { create: items },
        transactions: {
          create: {
            mode: pick(TRANSACTION_MODES, i),
            status: pick(TRANSACTION_STATUSES, i),
            user: { connect: { id: user.id } },
          },
        },
      },
```

fica:

```ts
        order_items: { create: items },
      },
```

- [ ] **Step 6: Gerar a migração e o client**

Run: `npx prisma migrate dev --name remove_legacy_transaction`
Expected: cria a migração (drop da tabela `transactions` + do tipo `TransactionStatus`), aplica-a, e regenera o Prisma Client sem erros.

- [ ] **Step 7: Verificar build e testes existentes**

Run: `yarn build && yarn test`
Expected: `tsc --noEmit` sem erros; toda a suite existente (helpers, routes, smoke) passa.

- [ ] **Step 8: Commit**

```bash
git add prisma/schema.prisma prisma/seeds/orders.ts prisma/migrations
git commit -m "chore(lote3): remover modelo legado Transaction (mantém TransactionMode)"
```

---

## Task 2: Helper `resolveRange` (datas + timezone)

**Files:**
- Create: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `date-fns`, `date-fns-tz`, `AppError`.
- Produces:
  - `type Bucket = 'hour' | 'day'`
  - `interface FinanceRange { from: Date; to: Date; bucket: Bucket }`
  - `resolveRange(from?: string, to?: string, now?: Date): FinanceRange`
  - `TZ` constante e helper interno `bucketKey(date: Date, bucket: Bucket): string` (exportado para reuso nos summarizers).

- [ ] **Step 1: Instalar dependências de data**

Run: `yarn add date-fns date-fns-tz`
Expected: adiciona `date-fns` e `date-fns-tz` a `dependencies`.

- [ ] **Step 2: Escrever o teste que falha**

Create `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import { resolveRange, bucketKey } from '@app/utils/financeHelpers';

describe('resolveRange', () => {
  // Lisbon em julho = UTC+1 (WEST). 00:00 local = 23:00 UTC do dia anterior.
  it('from/to explícitos: intervalo de um dia → bucket hour', () => {
    const r = resolveRange('2026-07-01', '2026-07-01');
    expect(r.from.toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-07-01T23:00:00.000Z');
    expect(r.bucket).toBe('hour');
  });

  it('intervalo de vários dias → bucket day', () => {
    const r = resolveRange('2026-07-01', '2026-07-07');
    expect(r.bucket).toBe('day');
    // 7 dias * 24h
    expect(r.to.getTime() - r.from.getTime()).toBe(7 * 24 * 3600 * 1000);
  });

  it('sem argumentos → hoje (usa now injetado)', () => {
    const now = new Date('2026-07-01T09:30:00.000Z');
    const r = resolveRange(undefined, undefined, now);
    expect(r.from.toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-07-01T23:00:00.000Z');
    expect(r.bucket).toBe('hour');
  });

  it('from depois de to → lança AppError', () => {
    expect(() => resolveRange('2026-07-08', '2026-07-01')).toThrow(
      'Intervalo inválido'
    );
  });
});

describe('bucketKey', () => {
  it('hour: rótulo em hora local de Lisboa', () => {
    // 10:00 UTC em julho = 11:00 Lisboa
    expect(bucketKey(new Date('2026-07-01T10:00:00Z'), 'hour')).toBe(
      '2026-07-01T11:00'
    );
  });

  it('day: rótulo em data local de Lisboa', () => {
    expect(bucketKey(new Date('2026-07-01T10:00:00Z'), 'day')).toBe(
      '2026-07-01'
    );
  });
});
```

- [ ] **Step 3: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "Cannot find module '@app/utils/financeHelpers'".

- [ ] **Step 4: Implementar `financeHelpers.ts` (parte 1)**

Create `src/app/utils/financeHelpers.ts`:

```ts
import { addDays, parseISO, format as fmtDate } from 'date-fns';
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';

import AppError from '@app/errors/AppError';

export const TZ = 'Europe/Lisbon';

export type Bucket = 'hour' | 'day';

export interface FinanceRange {
  from: Date;
  to: Date;
  bucket: Bucket;
}

// 00:00 (Lisboa) do dia `yyyy-MM-dd`, como instante UTC.
function localDayStartUtc(dateStr: string): Date {
  return fromZonedTime(`${dateStr}T00:00:00`, TZ);
}

export function resolveRange(
  from?: string,
  to?: string,
  now: Date = new Date()
): FinanceRange {
  const today = formatInTimeZone(now, TZ, 'yyyy-MM-dd');

  const fromStr = from ?? to ?? today;
  const toBase = to ?? from ?? today;
  const toExclusive = fmtDate(addDays(parseISO(toBase), 1), 'yyyy-MM-dd');

  const fromDate = localDayStartUtc(fromStr);
  const toDate = localDayStartUtc(toExclusive);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    throw new AppError('Datas inválidas');
  }
  if (fromDate >= toDate) {
    throw new AppError('Intervalo inválido: "from" depois de "to"');
  }

  const days = Math.round(
    (toDate.getTime() - fromDate.getTime()) / (24 * 3600 * 1000)
  );
  const bucket: Bucket = days <= 1 ? 'hour' : 'day';

  return { from: fromDate, to: toDate, bucket };
}

export function bucketKey(date: Date, bucket: Bucket): string {
  return formatInTimeZone(
    date,
    TZ,
    bucket === 'hour' ? "yyyy-MM-dd'T'HH:00" : 'yyyy-MM-dd'
  );
}
```

- [ ] **Step 5: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS (todos os testes de `resolveRange` e `bucketKey`).

- [ ] **Step 6: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts package.json yarn.lock
git commit -m "feat(finance): resolveRange + bucketKey com timezone Lisboa (TDD)"
```

---

## Task 3: Helper `summarizePayments` (KPIs + série)

**Files:**
- Modify: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `FinanceRange`, `bucketKey`, `round2`.
- Produces:
  - `interface PaymentLike { amount: number; mode: 'Cash' | 'Online'; received: number | null; change: number | null; admin_id: string | null; created_at: Date }`
  - `interface Kpis { revenue: number; count: number; averageTicket: number; cash: { amount: number; count: number }; online: { amount: number; count: number } }`
  - `interface SeriesPoint { bucket: string; revenue: number }`
  - `summarizePayments(payments: PaymentLike[], range: FinanceRange): { kpis: Kpis; series: SeriesPoint[] }`

- [ ] **Step 1: Escrever o teste que falha**

Adicionar a `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import { resolveRange, summarizePayments } from '@app/utils/financeHelpers';

describe('summarizePayments', () => {
  const range = resolveRange('2026-07-01', '2026-07-01'); // bucket hour, 24 buckets

  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 50, change: 20, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') }, // 11:00 Lisboa
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T10:30:00Z') }, // 11:00 Lisboa
  ];

  it('calcula KPIs (receita, count, ticket médio, split)', () => {
    const { kpis } = summarizePayments(payments, range);
    expect(kpis.revenue).toBe(50);
    expect(kpis.count).toBe(2);
    expect(kpis.averageTicket).toBe(25);
    expect(kpis.cash).toEqual({ amount: 30, count: 1 });
    expect(kpis.online).toEqual({ amount: 20, count: 1 });
  });

  it('ticket médio é 0 quando não há pagamentos', () => {
    const { kpis } = summarizePayments([], range);
    expect(kpis.revenue).toBe(0);
    expect(kpis.count).toBe(0);
    expect(kpis.averageTicket).toBe(0);
  });

  it('série contínua com buckets vazios a 0', () => {
    const { series } = summarizePayments(payments, range);
    expect(series).toHaveLength(24);
    const bucket11 = series.find((s) => s.bucket === '2026-07-01T11:00');
    expect(bucket11?.revenue).toBe(50);
    const bucket00 = series.find((s) => s.bucket === '2026-07-01T00:00');
    expect(bucket00?.revenue).toBe(0);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "summarizePayments is not a function".

- [ ] **Step 3: Implementar `summarizePayments`**

Adicionar a `src/app/utils/financeHelpers.ts` (topo: novo import de `round2`):

```ts
import { round2 } from '@app/utils/paymentHelpers';
```

E no fim do ficheiro:

```ts
export interface PaymentLike {
  amount: number;
  mode: 'Cash' | 'Online';
  received: number | null;
  change: number | null;
  admin_id: string | null;
  created_at: Date;
}

export interface Kpis {
  revenue: number;
  count: number;
  averageTicket: number;
  cash: { amount: number; count: number };
  online: { amount: number; count: number };
}

export interface SeriesPoint {
  bucket: string;
  revenue: number;
}

// Lista ordenada de todos os buckets em [from, to).
function bucketKeys(range: FinanceRange): string[] {
  const step = range.bucket === 'hour' ? 3600 * 1000 : 24 * 3600 * 1000;
  const keys: string[] = [];
  for (let t = range.from.getTime(); t < range.to.getTime(); t += step) {
    keys.push(bucketKey(new Date(t), range.bucket));
  }
  return [...new Set(keys)];
}

export function summarizePayments(
  payments: PaymentLike[],
  range: FinanceRange
): { kpis: Kpis; series: SeriesPoint[] } {
  const revenue = round2(payments.reduce((acc, p) => acc + p.amount, 0));
  const count = payments.length;

  const cashList = payments.filter((p) => p.mode === 'Cash');
  const onlineList = payments.filter((p) => p.mode === 'Online');

  const kpis: Kpis = {
    revenue,
    count,
    averageTicket: count === 0 ? 0 : round2(revenue / count),
    cash: {
      amount: round2(cashList.reduce((a, p) => a + p.amount, 0)),
      count: cashList.length,
    },
    online: {
      amount: round2(onlineList.reduce((a, p) => a + p.amount, 0)),
      count: onlineList.length,
    },
  };

  const totals = new Map<string, number>();
  for (const p of payments) {
    const key = bucketKey(p.created_at, range.bucket);
    totals.set(key, (totals.get(key) ?? 0) + p.amount);
  }

  const series: SeriesPoint[] = bucketKeys(range).map((bucket) => ({
    bucket,
    revenue: round2(totals.get(bucket) ?? 0),
  }));

  return { kpis, series };
}
```

- [ ] **Step 4: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts
git commit -m "feat(finance): summarizePayments — KPIs + série temporal (TDD)"
```

---

## Task 4: Helper `summarizeProducts` (relatório por produto)

**Files:**
- Modify: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `round2`.
- Produces:
  - `interface PaidItemLike { price: number; quantity: number; product_id: string; product: { name: string }; order: { id: string; table: { number: number } } }`
  - `interface ProductRow { product_id: string; name: string; quantity: number; revenue: number }`
  - `summarizeProducts(paidItems: PaidItemLike[], activeProducts: { id: string; name: string }[]): ProductRow[]`

- [ ] **Step 1: Escrever o teste que falha**

Adicionar a `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import { summarizeProducts } from '@app/utils/financeHelpers';

describe('summarizeProducts', () => {
  const active = [
    { id: 'p1', name: 'Burger' },
    { id: 'p2', name: 'Sumo' }, // não vendido
  ];
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 8, quantity: 1, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o2', table: { number: 5 } } },
    // produto inativo mas vendido
    { price: 3, quantity: 4, product_id: 'p9', product: { name: 'Antigo' }, order: { id: 'o1', table: { number: 3 } } },
  ];

  it('soma quantidade e valor por produto', () => {
    const rows = summarizeProducts(paidItems, active);
    const burger = rows.find((r) => r.product_id === 'p1');
    expect(burger).toEqual({ product_id: 'p1', name: 'Burger', quantity: 3, revenue: 24 });
  });

  it('inclui produto ativo não vendido a 0', () => {
    const rows = summarizeProducts(paidItems, active);
    const sumo = rows.find((r) => r.product_id === 'p2');
    expect(sumo).toEqual({ product_id: 'p2', name: 'Sumo', quantity: 0, revenue: 0 });
  });

  it('inclui produto inativo mas vendido no período', () => {
    const rows = summarizeProducts(paidItems, active);
    expect(rows.find((r) => r.product_id === 'p9')?.revenue).toBe(12);
  });

  it('ordena por revenue desc e depois nome (0 no fim)', () => {
    const rows = summarizeProducts(paidItems, active);
    expect(rows.map((r) => r.product_id)).toEqual(['p1', 'p9', 'p2']);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "summarizeProducts is not a function".

- [ ] **Step 3: Implementar `summarizeProducts`**

Adicionar a `src/app/utils/financeHelpers.ts`:

```ts
export interface PaidItemLike {
  price: number;
  quantity: number;
  product_id: string;
  product: { name: string };
  order: { id: string; table: { number: number } };
}

export interface ProductRow {
  product_id: string;
  name: string;
  quantity: number;
  revenue: number;
}

export function summarizeProducts(
  paidItems: PaidItemLike[],
  activeProducts: { id: string; name: string }[]
): ProductRow[] {
  const map = new Map<string, ProductRow>();

  for (const p of activeProducts) {
    map.set(p.id, { product_id: p.id, name: p.name, quantity: 0, revenue: 0 });
  }

  for (const it of paidItems) {
    const row =
      map.get(it.product_id) ??
      { product_id: it.product_id, name: it.product.name, quantity: 0, revenue: 0 };
    row.quantity = round2(row.quantity + it.quantity);
    row.revenue = round2(row.revenue + it.price * it.quantity);
    map.set(it.product_id, row);
  }

  return [...map.values()].sort(
    (a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)
  );
}
```

- [ ] **Step 4: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts
git commit -m "feat(finance): summarizeProducts — vendidos e não vendidos (TDD)"
```

---

## Task 5: Helper `summarizeByTable`

**Files:**
- Modify: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `PaidItemLike`, `round2`.
- Produces:
  - `interface TableRow { table_number: number; revenue: number; count: number }` (`count` = nº de pedidos distintos com itens pagos nessa mesa)
  - `summarizeByTable(paidItems: PaidItemLike[]): TableRow[]`

- [ ] **Step 1: Escrever o teste que falha**

Adicionar a `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import { summarizeByTable } from '@app/utils/financeHelpers';

describe('summarizeByTable', () => {
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 3, quantity: 4, product_id: 'p9', product: { name: 'Antigo' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 8, quantity: 1, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o2', table: { number: 5 } } },
  ];

  it('agrega receita e conta pedidos distintos por mesa', () => {
    const rows = summarizeByTable(paidItems);
    expect(rows).toEqual([
      { table_number: 3, revenue: 28, count: 1 },
      { table_number: 5, revenue: 8, count: 1 },
    ]);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "summarizeByTable is not a function".

- [ ] **Step 3: Implementar `summarizeByTable`**

Adicionar a `src/app/utils/financeHelpers.ts`:

```ts
export interface TableRow {
  table_number: number;
  revenue: number;
  count: number;
}

export function summarizeByTable(paidItems: PaidItemLike[]): TableRow[] {
  const map = new Map<number, { revenue: number; orders: Set<string> }>();

  for (const it of paidItems) {
    const n = it.order.table.number;
    const entry = map.get(n) ?? { revenue: 0, orders: new Set<string>() };
    entry.revenue = round2(entry.revenue + it.price * it.quantity);
    entry.orders.add(it.order.id);
    map.set(n, entry);
  }

  return [...map.entries()]
    .map(([table_number, e]) => ({
      table_number,
      revenue: e.revenue,
      count: e.orders.size,
    }))
    .sort((a, b) => b.revenue - a.revenue || a.table_number - b.table_number);
}
```

- [ ] **Step 4: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts
git commit -m "feat(finance): summarizeByTable (TDD)"
```

---

## Task 6: Helper `summarizeByAdmin`

**Files:**
- Modify: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `PaymentLike`, `round2`.
- Produces:
  - `interface AdminRow { admin_id: string | null; name: string; revenue: number; count: number }`
  - `summarizeByAdmin(payments: PaymentLike[], admins: { id: string; email: string | null }[]): AdminRow[]`

- [ ] **Step 1: Escrever o teste que falha**

Adicionar a `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import { summarizeByAdmin } from '@app/utils/financeHelpers';

describe('summarizeByAdmin', () => {
  const admins = [
    { id: 'a1', email: 'ana@jato.pt' },
    { id: 'a2', email: 'rui@jato.pt' },
  ];
  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 30, change: 0, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
    { amount: 15, mode: 'Cash' as const, received: 15, change: 0, admin_id: null, created_at: new Date('2026-07-01T12:00:00Z') },
  ];

  it('agrega por admin com nome e conta', () => {
    const rows = summarizeByAdmin(payments, admins);
    expect(rows).toEqual([
      { admin_id: 'a1', name: 'ana@jato.pt', revenue: 50, count: 2 },
      { admin_id: null, name: '—', revenue: 15, count: 1 },
    ]);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "summarizeByAdmin is not a function".

- [ ] **Step 3: Implementar `summarizeByAdmin`**

Adicionar a `src/app/utils/financeHelpers.ts`:

```ts
export interface AdminRow {
  admin_id: string | null;
  name: string;
  revenue: number;
  count: number;
}

export function summarizeByAdmin(
  payments: PaymentLike[],
  admins: { id: string; email: string | null }[]
): AdminRow[] {
  const names = new Map(admins.map((a) => [a.id, a.email ?? a.id]));
  const map = new Map<string, { revenue: number; count: number }>();

  for (const p of payments) {
    const key = p.admin_id ?? '__none__';
    const entry = map.get(key) ?? { revenue: 0, count: 0 };
    entry.revenue = round2(entry.revenue + p.amount);
    entry.count += 1;
    map.set(key, entry);
  }

  return [...map.entries()]
    .map(([key, e]) => ({
      admin_id: key === '__none__' ? null : key,
      name: key === '__none__' ? '—' : names.get(key) ?? key,
      revenue: e.revenue,
      count: e.count,
    }))
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
}
```

- [ ] **Step 4: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts
git commit -m "feat(finance): summarizeByAdmin (TDD)"
```

---

## Task 7: Helper `summarizeCashDrawer` + invariante de reconciliação

**Files:**
- Modify: `src/app/utils/financeHelpers.ts`
- Test: `src/__tests__/helpers/financeHelpers.test.ts`

**Interfaces:**
- Consumes: `PaymentLike`, `round2`.
- Produces:
  - `interface CashDrawer { expected: number; received: number; change: number }`
  - `summarizeCashDrawer(payments: PaymentLike[]): CashDrawer`

- [ ] **Step 1: Escrever o teste que falha (inclui reconciliação)**

Adicionar a `src/__tests__/helpers/financeHelpers.test.ts`:

```ts
import {
  summarizeCashDrawer,
  summarizePayments,
  summarizeProducts,
  summarizeByTable,
  resolveRange,
} from '@app/utils/financeHelpers';

describe('summarizeCashDrawer', () => {
  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 50, change: 20, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 15, mode: 'Cash' as const, received: 15, change: 0, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T12:00:00Z') },
  ];

  it('soma apenas Cash: expected/received/change', () => {
    const d = summarizeCashDrawer(payments);
    expect(d).toEqual({ expected: 45, received: 65, change: 20 });
    expect(d.received - d.change).toBe(d.expected);
  });
});

describe('invariante de reconciliação', () => {
  const range = resolveRange('2026-07-01', '2026-07-01');
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } }, // 16
    { price: 3, quantity: 3, product_id: 'p2', product: { name: 'Sumo' }, order: { id: 'o2', table: { number: 5 } } }, // 9
  ];
  const payments = [
    { amount: 16, mode: 'Cash' as const, received: 20, change: 4, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 9, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
  ];

  it('Σ produtos = receita = cash+online = Σ mesas', () => {
    const { kpis } = summarizePayments(payments, range);
    const products = summarizeProducts(paidItems, []);
    const tables = summarizeByTable(paidItems);
    const sumProducts = products.reduce((a, r) => a + r.revenue, 0);
    const sumTables = tables.reduce((a, r) => a + r.revenue, 0);

    expect(sumProducts).toBe(kpis.revenue);
    expect(kpis.cash.amount + kpis.online.amount).toBe(kpis.revenue);
    expect(sumTables).toBe(kpis.revenue);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test financeHelpers`
Expected: FAIL com "summarizeCashDrawer is not a function".

- [ ] **Step 3: Implementar `summarizeCashDrawer`**

Adicionar a `src/app/utils/financeHelpers.ts`:

```ts
export interface CashDrawer {
  expected: number;
  received: number;
  change: number;
}

export function summarizeCashDrawer(payments: PaymentLike[]): CashDrawer {
  const cash = payments.filter((p) => p.mode === 'Cash');
  return {
    expected: round2(cash.reduce((a, p) => a + p.amount, 0)),
    received: round2(cash.reduce((a, p) => a + (p.received ?? 0), 0)),
    change: round2(cash.reduce((a, p) => a + (p.change ?? 0), 0)),
  };
}
```

- [ ] **Step 4: Correr o teste para confirmar que passa**

Run: `yarn test financeHelpers`
Expected: PASS (incl. bloco de reconciliação).

- [ ] **Step 5: Commit**

```bash
git add src/app/utils/financeHelpers.ts src/__tests__/helpers/financeHelpers.test.ts
git commit -m "feat(finance): summarizeCashDrawer + teste de reconciliação (TDD)"
```

---

## Task 8: Endpoint `GET /finance/summary` (validator + controller + router + guarda)

**Files:**
- Create: `src/app/validators/finance.ts`
- Create: `src/app/controllers/FinanceController.ts`
- Create: `src/app/routes/finance.ts`
- Modify: `src/app/routes.ts`
- Test: `src/__tests__/finance.routes.test.ts`

**Interfaces:**
- Consumes: todos os helpers de `financeHelpers.ts`; `prisma`; `is(['ADMIN'])`; `validateRequest`.
- Produces: `GET /finance/summary?from&to` devolve `{ range, kpis, series, products, byTable, byAdmin, cashDrawer }`.

- [ ] **Step 1: Escrever o teste de guarda que falha**

Create `src/__tests__/finance.routes.test.ts`:

```ts
import request from 'supertest';
import { app } from '@app/app';

describe('finance routes — auth guard', () => {
  it('GET /finance/summary sem token → 401', async () => {
    const res = await request(app).get('/finance/summary');
    expect(res.status).toBe(401);
  });

  it('GET /finance/summary?from&to sem token → 401', async () => {
    const res = await request(app)
      .get('/finance/summary')
      .query({ from: '2026-07-01', to: '2026-07-07' });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Correr o teste para confirmar que falha**

Run: `yarn test finance.routes`
Expected: FAIL — a rota não existe (404 em vez de 401).

- [ ] **Step 3: Criar o validador Zod**

Create `src/app/validators/finance.ts`:

```ts
import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve estar no formato yyyy-MM-dd');

const financeSummarySchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
});

export type IFinanceSummaryQuery = z.infer<typeof financeSummarySchema>;

export const financeSummaryValidator = validateRequest({
  query: financeSummarySchema,
});
```

- [ ] **Step 4: Criar o controller**

Create `src/app/controllers/FinanceController.ts`:

```ts
import { Request, Response } from 'express';

import prisma from '@app/lib/prisma';
import {
  resolveRange,
  summarizePayments,
  summarizeProducts,
  summarizeByTable,
  summarizeByAdmin,
  summarizeCashDrawer,
} from '@app/utils/financeHelpers';
import { IFinanceSummaryQuery } from '@app/validators/finance';

class FinanceController {
  async summary(req: Request, res: Response) {
    const { from, to } = req.query as IFinanceSummaryQuery;

    const range = resolveRange(from, to);

    const payments = await prisma.payment.findMany({
      where: { created_at: { gte: range.from, lt: range.to } },
      include: {
        paid_items: {
          include: {
            product: { select: { name: true } },
            order: { include: { table: { select: { number: true } } } },
          },
        },
      },
    });

    const [activeProducts, admins] = await Promise.all([
      prisma.products.findMany({
        where: { active: true },
        select: { id: true, name: true },
      }),
      prisma.user.findMany({
        where: { role: 'ADMIN' },
        select: { id: true, email: true },
      }),
    ]);

    const paidItems = payments.flatMap((p) =>
      p.paid_items.map((it) => ({
        price: it.price,
        quantity: it.quantity,
        product_id: it.product_id,
        product: { name: it.product.name },
        order: { id: it.order_id, table: { number: it.order.table.number } },
      }))
    );

    const { kpis, series } = summarizePayments(payments, range);

    return res.json({
      range: {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        bucket: range.bucket,
      },
      kpis,
      series,
      products: summarizeProducts(paidItems, activeProducts),
      byTable: summarizeByTable(paidItems),
      byAdmin: summarizeByAdmin(payments, admins),
      cashDrawer: summarizeCashDrawer(payments),
    });
  }
}

export default new FinanceController();
```

- [ ] **Step 5: Criar o router**

Create `src/app/routes/finance.ts`:

```ts
import { Router } from 'express';

import financeController from '@app/controllers/FinanceController';
import is from '@app/middlewares/ensureAuthenticated';
import { financeSummaryValidator } from '@app/validators/finance';

const financeRouter = Router();

financeRouter.get(
  '/summary',
  is(['ADMIN']),
  financeSummaryValidator,
  financeController.summary
);

export default financeRouter;
```

- [ ] **Step 6: Montar o router em `routes.ts`**

Em `src/app/routes.ts`, adicionar o import:

```ts
import financeRouter from '@app/routes/finance';
```

e a montagem (junto às outras `routes.use`):

```ts
routes.use('/finance', financeRouter);
```

- [ ] **Step 7: Correr o teste de guarda + build**

Run: `yarn test finance.routes && yarn build`
Expected: PASS (401 em ambos os casos); `tsc --noEmit` sem erros.

- [ ] **Step 8: Commit**

```bash
git add src/app/validators/finance.ts src/app/controllers/FinanceController.ts src/app/routes/finance.ts src/app/routes.ts src/__tests__/finance.routes.test.ts
git commit -m "feat(finance): GET /finance/summary — validator + controller + router (TDD guarda)"
```

---

## Task 9: Emit `payment_created` no `createPayment`

**Files:**
- Modify: `src/app/websocket.ts`
- Modify: `src/app/controllers/OrderController.ts`

**Interfaces:**
- Consumes: `io` (Socket.IO server em `websocket.ts`).
- Produces: `paymentCreatedSocket(payload: { id: string; amount: number; mode: 'Cash' | 'Online'; created_at: Date }): void` — emite `payment_created` para a room `admin`.

- [ ] **Step 1: Adicionar `paymentCreatedSocket` a `websocket.ts`**

No fim de `src/app/websocket.ts`, adicionar:

```ts
interface IPaymentCreatedSocket {
  id: string;
  amount: number;
  mode: 'Cash' | 'Online';
  created_at: Date;
}

export const paymentCreatedSocket = (payload: IPaymentCreatedSocket) => {
  io.to('admin').emit('payment_created', payload);
};
```

- [ ] **Step 2: Emitir no `createPayment`**

Em `src/app/controllers/OrderController.ts`, atualizar o import do websocket:

```ts
import {
  createOrderSocket,
  updateOrderSocket,
} from '@app/websocket';
```

para:

```ts
import {
  createOrderSocket,
  updateOrderSocket,
  paymentCreatedSocket,
} from '@app/websocket';
```

O `createPayment` cria o `Payment` dentro de `prisma.$transaction` mas a variável `payment` está no escopo do callback. Para ter os dados a emitir, capturar o pagamento numa variável exterior. Localizar o início da transação:

```ts
    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
```

e alterar para capturar o resultado (declarar antes da transação e atribuir dentro):

```ts
    let createdPayment: { id: string; created_at: Date } | null = null;

    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
```

Dentro do callback, logo a seguir ao `tx.payment.create({...})`, adicionar:

```ts
      createdPayment = { id: payment.id, created_at: payment.created_at };
```

Depois do loop que emite `updateOrderSocket` (imediatamente antes do `return res.json({ amount, change });`), adicionar:

```ts
    if (createdPayment) {
      paymentCreatedSocket({
        id: createdPayment.id,
        amount,
        mode,
        created_at: createdPayment.created_at,
      });
    }
```

- [ ] **Step 3: Verificar build e testes de integração**

Run: `yarn build && yarn test`
Expected: `tsc --noEmit` limpo; suite passa (o teste de integração de pagamento do Lote 2 continua verde).

- [ ] **Step 4: Commit**

```bash
git add src/app/websocket.ts src/app/controllers/OrderController.ts
git commit -m "feat(finance): emitir payment_created para admin no createPayment"
```

---

## Task 10: Frontend — branch, shadcn chart, serviço `finance.ts`

**Files:** (repo `jato-food`)
- Create: `src/service/finance.ts`
- Create: `src/components/ui/chart.tsx` (gerado pelo shadcn)

**Interfaces:**
- Produces:
  - Tipos `IFinanceSummary` (mirror do backend).
  - `getFinanceSummary(token: string, params?: { from?: string; to?: string }): Promise<IFinanceSummary>`

- [ ] **Step 1: Criar a branch no frontend**

Run (em `jato-food`): `git checkout -b lote3-financial-dashboard`
Expected: "Switched to a new branch 'lote3-financial-dashboard'".

- [ ] **Step 2: Instalar o componente `chart` do shadcn (traz recharts)**

Run: `npx shadcn@latest add chart`
Expected: cria `src/components/ui/chart.tsx` e instala `recharts`.

- [ ] **Step 3: Criar o serviço `finance.ts`**

Create `src/service/finance.ts`:

```ts
import { api } from '@/lib/api';

export interface IFinanceRange {
  from: string;
  to: string;
  bucket: 'hour' | 'day';
}

export interface IFinanceKpis {
  revenue: number;
  count: number;
  averageTicket: number;
  cash: { amount: number; count: number };
  online: { amount: number; count: number };
}

export interface IFinanceSeriesPoint {
  bucket: string;
  revenue: number;
}

export interface IFinanceProductRow {
  product_id: string;
  name: string;
  quantity: number;
  revenue: number;
}

export interface IFinanceTableRow {
  table_number: number;
  revenue: number;
  count: number;
}

export interface IFinanceAdminRow {
  admin_id: string | null;
  name: string;
  revenue: number;
  count: number;
}

export interface IFinanceCashDrawer {
  expected: number;
  received: number;
  change: number;
}

export interface IFinanceSummary {
  range: IFinanceRange;
  kpis: IFinanceKpis;
  series: IFinanceSeriesPoint[];
  products: IFinanceProductRow[];
  byTable: IFinanceTableRow[];
  byAdmin: IFinanceAdminRow[];
  cashDrawer: IFinanceCashDrawer;
}

export const getFinanceSummary = async (
  token: string,
  params?: { from?: string; to?: string }
): Promise<IFinanceSummary> => {
  api.defaults.headers.Authorization = `Bearer ${token}`;
  const response = await api.get<IFinanceSummary>('/finance/summary', {
    params,
  });
  return response.data;
};
```

- [ ] **Step 4: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 5: Commit**

```bash
git add src/service/finance.ts src/components/ui/chart.tsx package.json package-lock.json
git commit -m "feat(finance): serviço getFinanceSummary + shadcn chart"
```

---

## Task 11: Frontend — utils de exportação (CSV) + estilos de impressão

**Files:** (repo `jato-food`)
- Create: `src/lib/financeExport.ts`
- Modify: `src/app/globals.css`

**Interfaces:**
- Consumes: `IFinanceSummary`.
- Produces:
  - `buildFinanceCsv(summary: IFinanceSummary): string`
  - `downloadCsv(filename: string, csv: string): void`

- [ ] **Step 1: Criar `financeExport.ts`**

Create `src/lib/financeExport.ts`:

```ts
import { IFinanceSummary } from '@/service/finance';

const eur = (n: number) => n.toFixed(2).replace('.', ',');

function line(cells: (string | number)[]): string {
  return cells
    .map((c) => {
      const s = String(c);
      return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(';');
}

export function buildFinanceCsv(summary: IFinanceSummary): string {
  const { range, kpis, products, byTable, byAdmin, cashDrawer } = summary;
  const rows: string[] = [];

  rows.push(line(['Período', range.from, range.to]));
  rows.push('');

  rows.push(line(['KPIs']));
  rows.push(line(['Receita total', eur(kpis.revenue)]));
  rows.push(line(['Nº pagamentos', kpis.count]));
  rows.push(line(['Ticket médio', eur(kpis.averageTicket)]));
  rows.push(line(['Cash', eur(kpis.cash.amount), kpis.cash.count]));
  rows.push(line(['Online', eur(kpis.online.amount), kpis.online.count]));
  rows.push('');

  rows.push(line(['Fecho de gaveta (Cash)']));
  rows.push(line(['Esperado', eur(cashDrawer.expected)]));
  rows.push(line(['Recebido', eur(cashDrawer.received)]));
  rows.push(line(['Troco', eur(cashDrawer.change)]));
  rows.push('');

  rows.push(line(['Produtos', 'Qtd', 'Valor']));
  for (const p of products) rows.push(line([p.name, p.quantity, eur(p.revenue)]));
  rows.push('');

  rows.push(line(['Mesa', 'Pedidos', 'Valor']));
  for (const t of byTable) rows.push(line([t.table_number, t.count, eur(t.revenue)]));
  rows.push('');

  rows.push(line(['Admin', 'Pagamentos', 'Valor']));
  for (const a of byAdmin) rows.push(line([a.name, a.count, eur(a.revenue)]));

  return rows.join('\n');
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 2: Adicionar estilos de impressão a `globals.css`**

No fim de `src/app/globals.css`, adicionar:

```css
@media print {
  /* Esconde tudo menos a área de impressão do dashboard financeiro */
  body * {
    visibility: hidden;
  }
  #finance-print,
  #finance-print * {
    visibility: visible;
  }
  #finance-print {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    padding: 16px;
  }
  .no-print {
    display: none !important;
  }
}
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/lib/financeExport.ts src/app/globals.css
git commit -m "feat(finance): exportação CSV + estilos de impressão"
```

---

## Task 12: Frontend — `PeriodSelector`

**Files:** (repo `jato-food`)
- Create: `src/components/finance/PeriodSelector.tsx`

**Interfaces:**
- Produces:
  - `interface Period { from?: string; to?: string; label: string }`
  - `<PeriodSelector value={Period} onChange={(p: Period) => void} />`
  - `todayStr()` e `daysAgoStr(n)` helpers (exportados para o `FinancePage` calcular presets).

- [ ] **Step 1: Criar `PeriodSelector.tsx`**

Create `src/components/finance/PeriodSelector.tsx`:

```tsx
'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { format, subDays } from 'date-fns';

export interface Period {
  from?: string;
  to?: string;
  label: string;
}

export const todayStr = () => format(new Date(), 'yyyy-MM-dd');
export const daysAgoStr = (n: number) => format(subDays(new Date(), n), 'yyyy-MM-dd');

const presets: Period[] = [
  { label: 'Hoje' },
  { label: '7 dias', from: daysAgoStr(6), to: todayStr() },
  { label: '30 dias', from: daysAgoStr(29), to: todayStr() },
];

interface Props {
  value: Period;
  onChange: (p: Period) => void;
}

export const PeriodSelector = ({ value, onChange }: Props) => {
  return (
    <div className="no-print flex flex-wrap items-end gap-2">
      <div className="flex gap-2">
        {presets.map((p) => (
          <Button
            key={p.label}
            variant={value.label === p.label ? 'default' : 'outline'}
            size="sm"
            onClick={() => onChange(p)}
          >
            {p.label}
          </Button>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <label className="flex flex-col text-xs text-muted-foreground">
          De
          <Input
            type="date"
            className="h-9 w-[150px]"
            value={value.from ?? ''}
            max={value.to ?? todayStr()}
            onChange={(e) =>
              onChange({
                label: 'Personalizado',
                from: e.target.value,
                to: value.to ?? todayStr(),
              })
            }
          />
        </label>
        <label className="flex flex-col text-xs text-muted-foreground">
          Até
          <Input
            type="date"
            className="h-9 w-[150px]"
            value={value.to ?? ''}
            max={todayStr()}
            onChange={(e) =>
              onChange({
                label: 'Personalizado',
                from: value.from ?? e.target.value,
                to: e.target.value,
              })
            }
          />
        </label>
      </div>
    </div>
  );
};
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/components/finance/PeriodSelector.tsx
git commit -m "feat(finance): PeriodSelector (presets + range custom)"
```

---

## Task 13: Frontend — `KpiCards` + `CashDrawerCard`

**Files:** (repo `jato-food`)
- Create: `src/components/finance/KpiCards.tsx`
- Create: `src/components/finance/CashDrawerCard.tsx`

**Interfaces:**
- Consumes: `IFinanceKpis`, `IFinanceCashDrawer`.
- Produces: `<KpiCards kpis={IFinanceKpis} />`, `<CashDrawerCard drawer={IFinanceCashDrawer} />`.

- [ ] **Step 1: Criar `KpiCards.tsx`**

Create `src/components/finance/KpiCards.tsx`:

```tsx
import { IFinanceKpis } from '@/service/finance';

const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;
const pct = (part: number, total: number) =>
  total === 0 ? '0%' : `${Math.round((part / total) * 100)}%`;

const Card = ({ title, value, hint }: { title: string; value: string; hint?: string }) => (
  <div className="rounded-2xl border bg-card p-4 shadow-sm">
    <p className="text-xs font-medium text-muted-foreground">{title}</p>
    <p className="mt-1 text-2xl font-semibold">{value}</p>
    {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
  </div>
);

export const KpiCards = ({ kpis }: { kpis: IFinanceKpis }) => {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Card title="Receita total" value={eur(kpis.revenue)} />
      <Card title="Nº pagamentos" value={String(kpis.count)} />
      <Card title="Ticket médio" value={eur(kpis.averageTicket)} />
      <Card
        title="Cash / Online"
        value={`${eur(kpis.cash.amount)} · ${eur(kpis.online.amount)}`}
        hint={`${pct(kpis.cash.amount, kpis.revenue)} cash · ${pct(
          kpis.online.amount,
          kpis.revenue
        )} online`}
      />
    </div>
  );
};
```

- [ ] **Step 2: Criar `CashDrawerCard.tsx`**

Create `src/components/finance/CashDrawerCard.tsx`:

```tsx
import { IFinanceCashDrawer } from '@/service/finance';

const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

export const CashDrawerCard = ({ drawer }: { drawer: IFinanceCashDrawer }) => {
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">Fecho de gaveta (Cash)</p>
      <div className="mt-3 grid grid-cols-3 gap-3 text-center">
        <div>
          <p className="text-xs text-muted-foreground">Esperado</p>
          <p className="text-lg font-semibold">{eur(drawer.expected)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Recebido</p>
          <p className="text-lg font-semibold">{eur(drawer.received)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Troco</p>
          <p className="text-lg font-semibold">{eur(drawer.change)}</p>
        </div>
      </div>
    </div>
  );
};
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/components/finance/KpiCards.tsx src/components/finance/CashDrawerCard.tsx
git commit -m "feat(finance): KpiCards + CashDrawerCard"
```

---

## Task 14: Frontend — `RevenueChart`

**Files:** (repo `jato-food`)
- Create: `src/components/finance/RevenueChart.tsx`

**Interfaces:**
- Consumes: `IFinanceSeriesPoint`, `IFinanceRange`, shadcn `chart` (`ChartContainer`, `ChartTooltip`, `ChartTooltipContent`), `recharts`.
- Produces: `<RevenueChart series={IFinanceSeriesPoint[]} bucket={'hour' | 'day'} />`.

- [ ] **Step 1: Criar `RevenueChart.tsx`**

Create `src/components/finance/RevenueChart.tsx`:

```tsx
'use client';

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { IFinanceSeriesPoint } from '@/service/finance';

const config: ChartConfig = {
  revenue: { label: 'Receita', color: 'hsl(var(--primary))' },
};

const tick = (bucket: 'hour' | 'day') => (value: string) =>
  bucket === 'hour' ? value.slice(11, 16) : value.slice(5); // HH:00 ou MM-DD

export const RevenueChart = ({
  series,
  bucket,
}: {
  series: IFinanceSeriesPoint[];
  bucket: 'hour' | 'day';
}) => {
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">Receita ao longo do tempo</p>
      <ChartContainer config={config} className="mt-3 h-[240px] w-full">
        <BarChart data={series} margin={{ left: 4, right: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="bucket"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={16}
            tickFormatter={tick(bucket)}
          />
          <YAxis tickLine={false} axisLine={false} width={40} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="revenue" fill="var(--color-revenue)" radius={4} />
        </BarChart>
      </ChartContainer>
    </div>
  );
};
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros. (Se o tipo `ChartConfig` não existir na versão instalada, remover a anotação `: ChartConfig` e o import correspondente.)

- [ ] **Step 3: Commit**

```bash
git add src/components/finance/RevenueChart.tsx
git commit -m "feat(finance): RevenueChart (shadcn chart + recharts)"
```

---

## Task 15: Frontend — `ProductsTable` + `TableBreakdown` + `AdminBreakdown`

**Files:** (repo `jato-food`)
- Create: `src/components/finance/ProductsTable.tsx`
- Create: `src/components/finance/Breakdowns.tsx`

**Interfaces:**
- Consumes: `IFinanceProductRow`, `IFinanceTableRow`, `IFinanceAdminRow`, shadcn `table`, shadcn `switch`.
- Produces: `<ProductsTable products={IFinanceProductRow[]} />`, `<TableBreakdown rows={IFinanceTableRow[]} />`, `<AdminBreakdown rows={IFinanceAdminRow[]} />`.

- [ ] **Step 1: Criar `ProductsTable.tsx`**

Create `src/components/finance/ProductsTable.tsx`:

```tsx
'use client';

import { useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { IFinanceProductRow } from '@/service/finance';

const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

export const ProductsTable = ({ products }: { products: IFinanceProductRow[] }) => {
  const [hideUnsold, setHideUnsold] = useState(false);

  const rows = hideUnsold ? products.filter((p) => p.quantity > 0) : products;
  const totalQty = rows.reduce((a, p) => a + p.quantity, 0);
  const totalRevenue = rows.reduce((a, p) => a + p.revenue, 0);

  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">Produtos</p>
        <div className="no-print flex items-center gap-2">
          <Switch id="hide-unsold" checked={hideUnsold} onCheckedChange={setHideUnsold} />
          <Label htmlFor="hide-unsold" className="text-xs text-muted-foreground">
            Esconder não vendidos
          </Label>
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Produto</TableHead>
            <TableHead className="text-right">Qtd</TableHead>
            <TableHead className="text-right">Valor</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.product_id} className={p.quantity === 0 ? 'text-muted-foreground' : ''}>
              <TableCell>{p.name}</TableCell>
              <TableCell className="text-right">{p.quantity}</TableCell>
              <TableCell className="text-right">{eur(p.revenue)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right">{totalQty}</TableCell>
            <TableCell className="text-right">{eur(totalRevenue)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
};
```

- [ ] **Step 2: Criar `Breakdowns.tsx` (mesa + admin)**

Create `src/components/finance/Breakdowns.tsx`:

```tsx
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { IFinanceAdminRow, IFinanceTableRow } from '@/service/finance';

const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

export const TableBreakdown = ({ rows }: { rows: IFinanceTableRow[] }) => (
  <div className="rounded-2xl border bg-card p-4 shadow-sm">
    <p className="mb-3 text-sm font-semibold">Receita por mesa</p>
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Mesa</TableHead>
          <TableHead className="text-right">Pedidos</TableHead>
          <TableHead className="text-right">Valor</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={3} className="text-center text-muted-foreground">
              Sem dados
            </TableCell>
          </TableRow>
        ) : (
          rows.map((t) => (
            <TableRow key={t.table_number}>
              <TableCell>Mesa {t.table_number}</TableCell>
              <TableCell className="text-right">{t.count}</TableCell>
              <TableCell className="text-right">{eur(t.revenue)}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  </div>
);

export const AdminBreakdown = ({ rows }: { rows: IFinanceAdminRow[] }) => (
  <div className="rounded-2xl border bg-card p-4 shadow-sm">
    <p className="mb-3 text-sm font-semibold">Receita por admin</p>
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Admin</TableHead>
          <TableHead className="text-right">Pagamentos</TableHead>
          <TableHead className="text-right">Valor</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={3} className="text-center text-muted-foreground">
              Sem dados
            </TableCell>
          </TableRow>
        ) : (
          rows.map((a) => (
            <TableRow key={a.admin_id ?? 'none'}>
              <TableCell>{a.name}</TableCell>
              <TableCell className="text-right">{a.count}</TableCell>
              <TableCell className="text-right">{eur(a.revenue)}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  </div>
);
```

- [ ] **Step 3: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add src/components/finance/ProductsTable.tsx src/components/finance/Breakdowns.tsx
git commit -m "feat(finance): ProductsTable + breakdowns por mesa/admin"
```

---

## Task 16: Frontend — `FinancePage`, rota, Sidebar e verificação final

**Files:** (repo `jato-food`)
- Create: `src/app/admin/finance/page.tsx`
- Create: `src/components/finance/FinancePage.tsx`
- Modify: `src/components/Sidebar.tsx`

**Interfaces:**
- Consumes: todos os componentes `finance/*`, `getFinanceSummary`, `useSocket`, `useSession`, `buildFinanceCsv`/`downloadCsv`.
- Produces: rota `/admin/finance`.

- [ ] **Step 1: Criar a página (server component com guarda)**

Create `src/app/admin/finance/page.tsx`:

```tsx
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { redirect } from 'next/navigation';
import { FinancePage } from '@/components/finance/FinancePage';

export default async function AdminFinancePage() {
  const data = await getServerSession(authOptions);

  if (data?.user.role !== 'ADMIN') {
    return redirect('/admin/login');
  }

  return (
    <main className="w-full">
      <FinancePage />
    </main>
  );
}
```

- [ ] **Step 2: Criar `FinancePage.tsx`**

Create `src/components/finance/FinancePage.tsx`:

```tsx
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { Download, Loader, Printer } from 'lucide-react';

import { useSocket } from '@/context/SocketContext';
import { getFinanceSummary, IFinanceSummary } from '@/service/finance';
import { buildFinanceCsv, downloadCsv } from '@/lib/financeExport';
import { Button } from '@/components/ui/button';
import {
  PeriodSelector,
  Period,
} from '@/components/finance/PeriodSelector';
import { KpiCards } from '@/components/finance/KpiCards';
import { CashDrawerCard } from '@/components/finance/CashDrawerCard';
import { RevenueChart } from '@/components/finance/RevenueChart';
import { ProductsTable } from '@/components/finance/ProductsTable';
import { TableBreakdown, AdminBreakdown } from '@/components/finance/Breakdowns';

export const FinancePage = () => {
  const session = useSession();
  const { socket } = useSocket();

  const [period, setPeriod] = useState<Period>({ label: 'Hoje' });
  const [summary, setSummary] = useState<IFinanceSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const periodRef = useRef(period);
  periodRef.current = period;

  const load = useCallback(
    async (p: Period) => {
      const jwt = session.data?.jwt;
      if (!jwt) return;
      try {
        const data = await getFinanceSummary(jwt, { from: p.from, to: p.to });
        setSummary(data);
      } catch {
        toast.error('Falha ao carregar dados financeiros');
      } finally {
        setIsLoading(false);
      }
    },
    [session.data?.jwt]
  );

  // carrega ao mudar período ou ao ter token
  useEffect(() => {
    setIsLoading(true);
    load(period);
  }, [load, period]);

  // refetch em tempo real quando entra pagamento (debounce)
  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout>;
    const handler = () => {
      clearTimeout(timer);
      timer = setTimeout(() => load(periodRef.current), 500);
    };
    socket.on('payment_created', handler);
    return () => {
      clearTimeout(timer);
      socket.off('payment_created', handler);
    };
  }, [socket, load]);

  const onExportCsv = () => {
    if (!summary) return;
    downloadCsv(`financeiro-${summary.range.from.slice(0, 10)}.csv`, buildFinanceCsv(summary));
  };

  if (isLoading && !summary) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Loader className="animate-spin" />
      </div>
    );
  }

  if (!summary) {
    return <div className="p-6 text-muted-foreground">Sem dados.</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Financeiro</h1>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onExportCsv}>
            <Download className="mr-1 h-4 w-4" /> CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1 h-4 w-4" /> Imprimir/PDF
          </Button>
        </div>
      </div>

      <PeriodSelector value={period} onChange={setPeriod} />

      <div id="finance-print" className="space-y-4">
        <KpiCards kpis={summary.kpis} />
        <RevenueChart series={summary.series} bucket={summary.range.bucket} />
        <div className="grid gap-4 lg:grid-cols-2">
          <ProductsTable products={summary.products} />
          <div className="space-y-4">
            <CashDrawerCard drawer={summary.cashDrawer} />
            <TableBreakdown rows={summary.byTable} />
            <AdminBreakdown rows={summary.byAdmin} />
          </div>
        </div>
      </div>
    </div>
  );
};
```

- [ ] **Step 3: Adicionar o item "Financeiro" à Sidebar**

Em `src/components/Sidebar.tsx`, atualizar o import de ícones:

```tsx
import { Home, LogOut, Package } from 'lucide-react';
```

para:

```tsx
import { BarChart3, Home, LogOut, Package } from 'lucide-react';
```

e o array `menus`:

```tsx
  const menus = [
    { name: 'Home', route: '/admin', Icon: Home },
    { name: 'Produtos', route: '/admin/products', Icon: Package },
  ];
```

para:

```tsx
  const menus = [
    { name: 'Home', route: '/admin', Icon: Home },
    { name: 'Produtos', route: '/admin/products', Icon: Package },
    { name: 'Financeiro', route: '/admin/finance', Icon: BarChart3 },
  ];
```

- [ ] **Step 4: Verificar typecheck e build**

Run: `npx tsc --noEmit && npx next build`
Expected: ambos limpos (sem erros de tipo nem de build).

- [ ] **Step 5: Screenshot de verificação (preview temporário)**

Iniciar o backend e o frontend, autenticar como ADMIN, abrir `/admin/finance`, registar um pagamento pelo drawer (Lote 2) e confirmar que o dashboard atualiza em tempo real. Tirar screenshot para um ficheiro temporário e apagá-lo no fim (como no Lote 1/2). Confirmar visualmente: KPIs, gráfico, tabela de produtos (com não vendidos), breakdowns, fecho de gaveta, e os botões CSV/Imprimir.

- [ ] **Step 6: Commit**

```bash
git add src/app/admin/finance/page.tsx src/components/finance/FinancePage.tsx src/components/Sidebar.tsx
git commit -m "feat(finance): página /admin/finance + item na Sidebar + refetch em tempo real"
```

---

## Self-Review (feito ao escrever o plano)

**Cobertura da spec:**
- Endpoint único `GET /finance/summary` → Task 8. ✅
- KPIs (receita, count, ticket médio, split Cash/Online) → Task 3 / Task 13. ✅
- Série temporal + bucket hora/dia + buckets vazios a 0 → Task 2/3 / Task 14. ✅
- Relatório de produtos base itens pagos (vendidos + não vendidos, ordenação, inativos) → Task 4 / Task 15. ✅
- Breakdown por mesa e por admin → Tasks 5, 6 / Task 15. ✅
- Fecho de gaveta (cash) → Task 7 / Task 13. ✅
- Timezone Europe/Lisbon + contrato de datas → Task 2. ✅
- Exportação CSV + PDF/impressão com todos os blocos → Task 11 / Task 16. ✅
- Tempo real `payment_created` + refetch com debounce → Task 9 / Task 16. ✅
- Remoção do legado `Transaction` (schema + migração + seed) → Task 1. ✅
- Sidebar + rota `/admin/finance` com guarda ADMIN → Task 16. ✅
- Invariante de reconciliação testada → Task 7. ✅
- Guarda de rota 401 → Task 8. ✅

**Consistência de tipos:** os nomes/assinaturas dos helpers (`resolveRange`, `summarizePayments`, `summarizeProducts`, `summarizeByTable`, `summarizeByAdmin`, `summarizeCashDrawer`, `bucketKey`) e das interfaces (`FinanceRange`, `Kpis`, `SeriesPoint`, `PaymentLike`, `PaidItemLike`, `ProductRow`, `TableRow`, `AdminRow`, `CashDrawer`) são idênticos entre a definição (Tasks 2–7), o consumo no controller (Task 8) e o mirror do frontend `IFinanceSummary` (Task 10). ✅

**Sem placeholders:** todos os steps de código têm código completo; comandos com output esperado. ✅
