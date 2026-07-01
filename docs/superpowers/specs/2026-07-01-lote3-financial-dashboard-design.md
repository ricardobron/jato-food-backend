# Lote 3 — Dashboard financeiro

**Data:** 2026-07-01
**Âmbito:** Backend (`jato-food-backend`) + Frontend (`jato-food`)
**Assenta em:** Lote 2 (branch `lote2-payment-drawer` em ambos os repos)

## Contexto

O JATO é uma app de pedidos de restaurante (Express + Prisma + Socket.IO no
backend; Next.js 14 + shadcn/ui no frontend). O Lote 1 deu ao admin a gestão
manual de pedidos; o Lote 2 acrescentou o **drawer de pagamento**, que persiste
cada pagamento no modelo `Payment` (`amount`, `mode`, `received`, `change`,
`admin_id`, `user_id`, `paid_items[]`, `created_at`). Este é o **terceiro de
quatro lotes**.

Hoje os pagamentos ficam registados mas **não há nenhuma vista que os agregue**.
Este lote acrescenta um **dashboard financeiro** no admin: KPIs de receita,
gráfico de receita no tempo, relatório por produto (vendidos e não vendidos),
breakdowns por mesa e por admin, fecho de gaveta (cash), e exportação
(CSV + PDF/impressão). Tudo com filtro de período e atualização em tempo real
quando entra um novo pagamento.

Aproveita-se ainda o lote para **remover o modelo legado `Transaction`** (nunca
usado; anotado para limpeza no Lote 2).

### Estado atual relevante
- Schema: `Payment (user_id, admin_id, mode, amount, received, change,
  created_at, paid_items OrderItem[])`; `OrderItem (product_id, price, quantity,
  paid, payment_id)`; `Order (order_number, total, status, table_id, user_id)`;
  `Products (name, price, active)`; `Tables (number)`; `User (role, email)`.
- Enums: `TransactionMode = Cash | Online` (reutilizado pelo `Payment`),
  `OrderStatus = Preparing | Paid | Delivered`.
- Modelo legado **`Transaction`** + enum **`TransactionStatus`** existem mas
  **nunca são usados** por nenhum controller/serviço.
- Backend: controllers em `src/app/controllers/`, routers em
  `src/app/routes/` (montados em `src/app/routes.ts`), helpers em
  `src/app/utils/`, validadores Zod em `src/app/validators/`, middleware
  `is([...])` (`ensureAuthenticated`). `OrderController.createPayment` (Lote 2)
  cria o `Payment`, marca linhas pagas e emite `order_updated` para
  `['admin', ...userSocketIds]`.
- Frontend: admin em `src/app/admin/*`, `Sidebar` com itens Home/Produtos,
  serviços em `src/service/`, cliente axios `@/lib/api`, shadcn com
  `table`/`select`/`popover`/`button`/`input`, `date-fns`, `socket.io-client`,
  `sonner`. **Sem** biblioteca de gráficos.

## Decisões (do brainstorming)

1. **Âmbito de métricas:** resumo essencial de receita (não operacional). A
   fonte de verdade é o modelo `Payment`.
2. **Período:** presets rápidos (Hoje / 7 dias / 30 dias) + range custom
   (de/até). Backend recebe `from`/`to`; limites de dia em `Europe/Lisbon`.
3. **Tempo real:** `createPayment` emite `payment_created` para a room `admin`;
   o dashboard, ao receber, **re-consulta** o período atual (refetch com
   debounce). Toda a agregação fica no backend — nunca no cliente.
4. **Relatório por produto** na base **itens pagos** (`Payment.paid_items`), para
   **reconciliar com a receita**: Σ valor por produto = receita total. Produtos
   não vendidos aparecem a `0`.
5. **Breakdowns extra** no âmbito: por **mesa**, por **admin**, e **fecho de
   gaveta** (cash).
6. **Exportação** no âmbito: **CSV** (download no cliente) + **PDF/impressão**
   (CSS de impressão + `window.print()`). Ambos incluem **todos** os blocos
   (KPIs, produtos, por mesa, por admin, fecho de gaveta).
7. **Limpeza:** remover o modelo legado `Transaction` e o enum
   `TransactionStatus` (mantendo `TransactionMode`, reutilizado pelo `Payment`).

## Arquitetura

- **Backend:** novo `FinanceController` + router `/finance` (montado em
  `routes.ts`), separado do `OrderController` (evita misturar gestão de pedidos
  com relatórios). Um **único endpoint** `GET /finance/summary?from&to` devolve
  todos os blocos numa resposta. Agregação em **helpers puros** (TDD), sem
  lógica inline no controller.
- **Frontend:** página nova `/admin/finance` + item "Financeiro" na `Sidebar`.
  Consome o endpoint via `service/finance.ts`. Sub-componentes por bloco.
- **Sincronização:** única alteração ao Lote 2 é o novo emit `payment_created`.

*Alternativa rejeitada:* estender o `OrderController` — deixa um controller já
grande a acumular responsabilidades de relatório.

## Modelo de dados (alterações de schema)

O Lote 3 **não adiciona** campos de negócio — lê `Payment`/`OrderItem`/
`Products`/`Order`/`Tables`/`User` como estão. A única alteração de schema é a
**remoção do legado**:

- **Migração Prisma (drop-only):** dropa a tabela `transactions` e o enum
  `TransactionStatus`.
- Remove do `schema.prisma`: `model Transaction`, e as back-relations
  `User.Transaction` e `Order.transactions`.
- **Mantém** o enum `TransactionMode` (Cash | Online), usado pelo `Payment`.
- **Pré-verificação:** grep por `Transaction`/`transactions` no código para
  confirmar que nenhum controller/serviço/teste o referencia antes de remover.

## Backend

Novo router `src/app/routes/finance.ts` (montado como `/finance` em
`routes.ts`), rota `is(['ADMIN'])` + validador Zod:

- **`GET /finance/summary`** — query `?from=<ISO>&to=<ISO>` (ambos opcionais;
  default = "Hoje" em `Europe/Lisbon`). Fluxo do `FinanceController.summary`:
  1. Valida a query (Zod) → `resolveRange(from, to)`.
  2. `prisma.payment.findMany({ where: { created_at: { gte: from, lte: to } },
     include: { paid_items: { include: { product: true, order: { include: {
     table: true } } } } } })`.
  3. `prisma.products.findMany({ where: { active: true } })` (para produtos a `0`).
  4. `prisma.user.findMany({ where: { role: 'ADMIN' } })` (nomes para `byAdmin`).
  5. Passa tudo aos helpers puros e responde.

Resposta:

```jsonc
{
  "range": { "from": "…", "to": "…", "bucket": "hour" | "day" },
  "kpis": {
    "revenue": 342.50,                 // Σ amount no período
    "count": 27,                       // nº de pagamentos
    "averageTicket": 12.69,            // revenue / count (0 se count=0)
    "cash":   { "amount": 210.0, "count": 18 },
    "online": { "amount": 132.5, "count": 9 }
  },
  "series": [                          // receita ao longo do tempo (gráfico)
    { "bucket": "2026-07-01T09:00", "revenue": 40.0 },
    { "bucket": "2026-07-01T10:00", "revenue": 85.5 }
  ],
  "products": [                        // base: itens pagos
    { "product_id": "…", "name": "Burger", "quantity": 12, "revenue": 96.0 },
    { "product_id": "…", "name": "Sumo",   "quantity": 0,  "revenue": 0.0 }
  ],
  "byTable": [ { "table_number": 3, "revenue": 120.0, "count": 8 } ],
  "byAdmin": [ { "admin_id": "…", "name": "ana@…", "revenue": 200.0, "count": 15 } ],
  "cashDrawer": { "expected": 210.0, "received": 235.0, "change": 25.0 }
}
```

Regras de agregação:
- **`series`:** intervalo ≤ 1 dia → buckets **horários**; caso contrário →
  buckets **diários**. Buckets vazios preenchidos a `0` (série contínua).
- **`products`:** união dos `Products` **ativos** + produtos referenciados por
  itens pagos no período (não perde produto entretanto desativado que vendeu).
  `quantity = Σ quantity`, `revenue = Σ price*quantity`. Ordenação: `revenue`
  desc, depois os de `0` por nome.
- **`byTable`:** agrega itens pagos por `order.table.number`.
- **`byAdmin`:** agrega `Payment` por `admin_id`, mapeando o nome via `User`
  (role ADMIN); `admin_id` nulo → nome `"—"`.
- **`cashDrawer`:** só pagamentos `Cash`. `expected = Σ amount`,
  `received = Σ received`, `change = Σ change`.

Helpers (TDD, novo `src/app/utils/financeHelpers.ts`):
- `resolveRange(from?, to?)` → `{ from, to, bucket }` — default "hoje" em
  `Europe/Lisbon`, valida `from ≤ to`, escolhe `hour`/`day`.
- `summarizePayments(payments, range)` → `{ kpis, series }` (puro).
- `summarizeProducts(paidItems, activeProducts)` → `products[]` (puro).
- `summarizeByTable(paidItems)` → `byTable[]` (puro).
- `summarizeByAdmin(payments, admins)` → `byAdmin[]` (puro).
- `summarizeCashDrawer(payments)` → `cashDrawer` (puro).

**Invariante de reconciliação** (garantida por testes):
`Σ products[].revenue == kpis.revenue == kpis.cash.amount + kpis.online.amount`
`== Σ byTable[].revenue`; e `cashDrawer.received − cashDrawer.change ==
cashDrawer.expected == kpis.cash.amount`.

Alteração ao Lote 2:
- **`OrderController.createPayment`** passa a emitir também **`payment_created`**
  para a room `admin` (payload leve, ex.: `{ id, amount, mode, created_at }`),
  depois dos `order_updated` já existentes. Não altera o fluxo de pagamento.

## Frontend

- **Serviço** — novo `src/service/finance.ts`: `getFinanceSummary({ from?, to? })`
  → tipos `IFinanceSummary` (`range`, `kpis`, `series[]`, `products[]`,
  `byTable[]`, `byAdmin[]`, `cashDrawer`). Usa o `api` (axios) existente.
- **Rota/página** — `src/app/admin/finance/page.tsx` (server component com a
  mesma guarda de `admin/page.tsx`: sessão `ADMIN` senão
  `redirect('/admin/login')`) → renderiza o client `FinancePage`.
- **`FinancePage`** (client): detém o estado do período, faz o fetch, subscreve
  o socket `payment_created` (room `admin`) → **refetch com debounce** do
  período atual. Trata loading / vazio / erro. Aloja os botões de exportação.
- **`PeriodSelector`:** presets (Hoje / 7 dias / 30 dias) + range custom com dois
  `input type="date"` (de/até). Sem dependência nova. Emite `{ from, to }`.
- **`KpiCards`:** Receita total, Nº pagamentos, Ticket médio, e split
  **Cash/Online** (valor + %).
- **`RevenueChart`:** gráfico de barras da `series`. **Dependência nova:**
  shadcn `chart` (assenta em `recharts`). Rótulos via `date-fns` conforme
  `range.bucket` (hora vs dia).
- **`ProductsTable`** (shadcn `table`): **Produto · Qtd · Valor**, pela ordem do
  backend; não-vendidos (`0`) esmaecidos; linha de **total** no fim
  (reconciliação visível). Toggle "esconder não vendidos".
- **`TableBreakdown`** (receita por mesa), **`AdminBreakdown`** (receita por
  admin), **`CashDrawerCard`** (esperado / recebido / troco).
- **Exportação** (componente/util `financeExport.ts`):
  - **CSV:** gera no cliente (Blob download) a partir dos dados já carregados,
    incluindo **todos** os blocos (KPIs, produtos, por mesa, por admin, fecho de
    gaveta). Sem dependência nova.
  - **PDF/Impressão:** botão único "Imprimir/PDF" → **CSS de impressão** +
    `window.print()` (o diálogo permite "Guardar como PDF"). Layout de impressão
    limpo (esconde sidebar/controlos; mostra período e todos os blocos).
- **Sidebar:** novo item `{ name: 'Financeiro', route: '/admin/finance',
  Icon: BarChart3 }` (lucide).

## Sincronização

`createPayment` emite `payment_created` para `admin`. O dashboard re-consulta
`GET /finance/summary` do período selecionado (refetch com debounce). A
agregação é sempre server-side; o cliente nunca recalcula números.

## Testes / verificação

- **Backend:** helpers TDD — `resolveRange` (default/timezone/validação
  `from ≤ to`/escolha de bucket); `summarizePayments` (split Cash/Online, ticket
  médio, bucketing horário vs diário, buckets vazios a `0`); `summarizeProducts`
  (soma qtd/valor, produto a `0`, produto inativo mas vendido, ordenação);
  `summarizeByTable`/`summarizeByAdmin` (agrupamento, `admin_id` nulo →`"—"`);
  `summarizeCashDrawer`; **teste da invariante de reconciliação**. Teste de
  integração de guarda de rota (401 sem token) para `GET /finance/summary`.
  Migração Prisma (drop `Transaction`) aplicada. Jest + Supertest (infra Lote 1/2).
- **Frontend:** `npx tsc --noEmit` + `npx next build` limpos; screenshot de um
  preview temporário (apagado no fim), como no Lote 1/2.

## Fora de âmbito (lotes seguintes / futuro)

- Reembolsos/estornos e o seu efeito nas métricas (não há reembolsos ainda).
- Comparações período-a-período (vs. semana anterior) e metas.
- Gráficos de outras dimensões além de receita no tempo.
- Divisão de receita por unidade dentro de uma linha (já fora desde o Lote 2).
