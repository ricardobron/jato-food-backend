# Lote 2 — Drawer de pagamento

**Data:** 2026-07-01
**Âmbito:** Backend (`jato-food-backend`) + Frontend (`jato-food`)
**Assenta em:** Lote 1 (branch `lote1-admin-order-management` em ambos os repos)

## Contexto

O JATO é uma app de pedidos de restaurante (Express + Prisma + Socket.IO no
backend; Next.js 14 + shadcn/ui no frontend). O Lote 1 deu ao admin a gestão
manual de pedidos (criar, editar itens, mudar estado, ver contacto) com
sincronização em tempo real. Este é o **segundo de quatro lotes**.

Hoje "pagar" é apenas `Order.status = 'Paid'` (via select de estado do Lote 1).
Não há registo de valor, modo, nem troco. O modelo `Transaction` existe no
schema mas **nunca é usado**.

Este lote acrescenta um **drawer de pagamento**: a partir do card de um pedido,
o admin abre um painel que agrupa todos os pedidos não-pagos daquele telemóvel
(potencialmente em várias mesas), seleciona linhas de produto (ou pedidos
inteiros) a pagar, escolhe o modo (Cash/Online) e, para dinheiro, indica o valor
recebido e vê o troco. Cada pagamento fica registado e sincroniza em tempo real
para admin e cliente.

### Estado atual relevante
- Schema: `Order (total, status, user_id, table_id)`, `OrderItem (product_id,
  price, quantity, checked)`, `User (phone_number)`, `Tables (number)`.
  `Transaction (order_id, user_id, mode, status)` existe mas está **por usar** e
  **não tem campo de montante**.
- `OrderStatus` = `Preparing | Paid | Delivered`. `TransactionMode` = `Cash | Online`.
- `OrderController` tem `find/create/update/createByAdmin/updateItems/updateStatus`.
  Helpers em `utils/orderHelpers.ts` (`maskPhone`, `buildOrderItems`,
  `formatOrderForSocket`).
- Sockets `order_created`/`order_updated` emitidos a `['admin', ...userSocketIds]`;
  o handler `order_updated` no frontend substitui o pedido inteiro no estado
  (corrigido no fim do Lote 1).

## Decisões (do brainstorming)

1. **Granularidade do pagamento:** por **linha de produto** (`OrderItem`). Pagar
   um pedido inteiro = pagar todas as suas linhas. Pagar produtos específicos em
   vários pedidos é permitido. **Sem** divisão por unidade dentro de uma linha
   (Burger x2 paga-se de uma vez).
2. **Um pagamento pode cobrir linhas de vários pedidos** numa só ação → o registo
   de pagamento **não fica preso a um `order_id`**.
3. **Registo persistido:** cada ação de pagamento cria um registo com `mode`,
   `amount` e, para Cash, `received` + `change`. Alimenta o dashboard financeiro
   (Lote 3).
4. **Modo `Online` é só um modo registado** (ex.: MB Way/transferência feita à
   parte) — **sem integração de gateway** neste lote. Troco só se aplica a Cash.
5. **Entrada:** botão **"Pagar"** no card do pedido (admin), que abre o drawer
   focado no grupo do telemóvel desse pedido.
6. **Estado do pedido:** um pedido passa a `Paid` **quando todas as suas linhas
   ficam pagas**.

## Modelo de dados (alterações de schema)

Novo modelo `Payment` + estado de pago por linha:

```prisma
model Payment {
  id       String  @id @default(cuid())
  user_id  String            // dono do grupo (cliente/telemóvel)
  admin_id String?           // admin que registou (req.user.id)
  mode     TransactionMode   // Cash | Online (enum já existe)
  amount   Float             // Σ price*quantity das linhas pagas nesta ação
  received Float?            // só Cash
  change   Float?            // só Cash (received - amount)

  created_at DateTime @default(now())
  updated_at DateTime @default(now()) @updatedAt

  user       User        @relation(fields: [user_id], references: [id])
  paid_items OrderItem[]

  @@map(name: "payments")
}
```

`OrderItem` ganha:

```prisma
  paid       Boolean @default(false)
  payment_id String?
  payment    Payment? @relation(fields: [payment_id], references: [id])
```

`User` ganha a back-relation `payments Payment[]`.

- **`amount` = Σ `price*quantity`** das linhas incluídas na ação.
- **Cash:** `received` obrigatório e `≥ amount`; `change = received - amount`.
- **Online:** `received`/`change` ficam `null`.
- O modelo legado **`Transaction` fica intocado** (por usar) — anotado para
  limpeza futura; o enum `TransactionMode` é reutilizado.

*Alternativa rejeitada:* reutilizar `Transaction` com uma linha por pedido
afetado — não modela o pagamento cross-pedido nem o troco único.

## Backend

Rotas novas em `routes/order.ts`, todas `is(['ADMIN'])` + validador Zod:

- **`GET /order/:id/payment-group`** — dado um pedido, devolve o grupo do cliente:
  telemóvel mascarado + todos os pedidos **não totalmente pagos** desse `user_id`,
  com as suas linhas (`id, name, price, quantity, paid`), a mesa, e o total em
  dívida do grupo (Σ das linhas não pagas). Reutiliza `maskPhone`.
- **`POST /order/payment`** — body `{ order_item_ids: string[], mode: 'Cash'|'Online',
  received?: number }`:
  1. Carrega as `OrderItem` pedidas; valida que existem e que **nenhuma está já
     paga** (senão `AppError`).
  2. `amount = Σ price*quantity`; para Cash exige `received ≥ amount` e calcula
     `change`.
  3. Numa transação: cria `Payment`; marca as linhas `paid = true` +
     `payment_id`; para cada pedido afetado, se **todas** as suas linhas ficarem
     pagas → `status = 'Paid'`.
  4. Emite `order_updated` (via `formatOrderForSocket`) para **cada pedido
     afetado**, a `['admin', ...userSocketIds]`.
  5. Devolve `{ amount, change }`.

Helpers (TDD, em `utils/orderHelpers.ts` ou novo `utils/paymentHelpers.ts`):
- `computePayment(items, mode, received)` → `{ amount, change }` (+ validação de
  `received` para Cash).
- montagem do grupo (pedidos não-totalmente-pagos + total em dívida).
- `isOrderFullyPaid(orderItems)` → boolean.

Alterações a código do Lote 1:
- **`formatOrderForSocket`** passa a incluir `paid` em cada `order_item`.
- **`updateItems`** (edição do Lote 1, que faz delete+create de itens) passa a
  ser **bloqueado se o pedido tiver alguma linha paga** →
  `AppError('Não é possível editar um pedido com pagamentos')`. (Caso contrário a
  edição apagaria o estado de pago.)
- `find` e os includes de socket passam a trazer `paid`/`payment` conforme
  necessário.

## Frontend

- **Serviços** (`service/order.ts` ou novo `service/payment.ts`):
  `getPaymentGroup(orderId)`, `createPayment({ order_item_ids, mode, received })`.
  `IOrderItem` ganha `paid: boolean`.
- **shadcn:** adicionar `sheet` (slide-over lateral) para o drawer.
- **`PaymentDrawer`:** lista os pedidos do grupo, cada um com checkbox por linha
  + atalho "pagar pedido inteiro" (seleciona todas as linhas do pedido); total
  "a pagar agora" ao vivo; toggle Cash/Online; input de recebido + troco
  calculado (só Cash); botão confirmar → `createPayment` + toasts. Reage a
  `order_updated` (linhas pagas/pedidos saldados saem da lista).
- **`CartOrder`:** botão **"Pagar"** (admin, só quando o pedido não está
  totalmente pago) que abre o `PaymentDrawer` do grupo desse pedido; linhas já
  pagas aparecem marcadas (tag "pago"/riscado).

## Sincronização

Todo o pagamento emite `order_updated` (evento existente) por cada pedido
afetado → admin e cliente atualizam em tempo real; pedidos totalmente pagos
mostram `Paid`; o cliente vê as suas linhas marcadas como pagas.

## Testes / verificação

- **Backend:** helpers TDD (`computePayment`/troco, montagem do grupo,
  `isOrderFullyPaid`); teste de integração de guarda de rotas (401 sem token) para
  as rotas novas; migração Prisma aplicada. Jest + Supertest (infra do Lote 1).
- **Frontend:** `npx tsc --noEmit` + `npx next build` limpos; screenshot de um
  preview temporário (apagado no fim), como no Lote 1.

## Fora de âmbito (lotes seguintes / futuro)

- Integração de gateway de pagamento real (SDK/webhooks).
- Divisão por unidade dentro de uma linha (só linha inteira).
- Editar itens de um pedido que já tenha pagamentos (bloqueado).
- Reembolsos / anular pagamentos.
- Dashboard financeiro (Lote 3).
- Remoção do modelo legado `Transaction`.
