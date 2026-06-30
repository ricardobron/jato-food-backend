# Lote 1 — Gestão de pedidos no admin

**Data:** 2026-06-30
**Âmbito:** Backend (`jato-food-backend`) + Frontend (`jato-food`)
**Estado:** Design aprovado, a aguardar revisão do spec

## Contexto

A app Jato (pedidos de comida à mesa) tem um painel admin que lista pedidos em
tempo real (Socket.IO) e um fluxo de cliente para criar pedidos. Este é o
**primeiro de quatro lotes** de melhorias. Os lotes seguintes (drawer de
pagamento, dashboard financeiro, notificações) terão specs próprios.

Este lote acrescenta ao admin a capacidade de **gerir pedidos manualmente**:
criar, editar itens, mudar estado, e ver os dados de contacto de quem fez o
pedido.

### Estado atual relevante

- `OrderController` tem `find`, `create` (cliente), `update` (avança estado).
- `create` associa o pedido ao `user_id` do token (o cliente autenticado).
- O `total` em `create` tem um **bug**: soma `price + quantity` em vez de
  `price * quantity` (linha ~84). Será corrigido ao extrair a lógica partilhada.
- Realtime: `createOrderSocket` / `updateOrderSocket` emitem `order_created` /
  `order_updated` para a sala `admin` e para as ligações do cliente. O
  `Order.tsx` no frontend já escuta estes eventos e atualiza a lista.
- Schema: `User.phone_number` existe; `Order → User` e `Order → Tables`
  existem. **Sem alterações de schema neste lote.**

## Decisões (do brainstorming)

1. **Dono do pedido manual:** telemóvel + mesa. Encontra `User` cliente por
   `phone_number`; se não existir, cria um novo `User` (role `USER`).
2. **Edição parcial:** altera **itens** (add/remover/quantidade, total
   recalcula) e **estado**. Mesa e telemóvel ficam fixos após criação.
3. **Restrição de edição de itens:** só pedidos **não-pagos**
   (`Preparing`/`Delivered`). `Paid` → bloqueado (erro). Mudar estado é sempre
   permitido.
4. **Select de estado:** permite qualquer estado, **incluindo `Paid`** (paga
   rápido). O drawer de pagamento (Lote 2) será o fluxo recomendado para troco/
   pagamento parcial.
5. **Detalhes do cliente:** **Popover** no card, junto a um icon. Mostra
   telemóvel, mesa e hora.
6. **Acesso:** todas as novas ações são **só ADMIN**. O cliente mantém a vista
   de leitura, sem telemóveis de outros nem controlos de gestão.
7. **Sincronização:** mudança de estado e edição de itens propagam via
   **Socket.IO** para cliente **e** admin (como o `order_item_update` atual),
   não só por resposta HTTP. Os endpoints REST fazem a escrita e disparam os
   eventos socket existentes (`order_updated`).
8. **Telemóvel — privacidade:** a DB guarda o número **inteiro**; a web recebe-o
   **mascarado** — apenas os **2 primeiros** e **3 últimos** dígitos visíveis
   (ex.: `912345789` → `91••••789`). A máscara é aplicada **no backend** antes de
   enviar (resposta HTTP e payload socket), para o número completo nunca chegar
   ao browser.

## Arquitetura

### Backend (`jato-food-backend`)

Sem alterações de schema. Mudanças em `OrderController` e `routes/order.ts`.

**Helpers partilhados** (novos, no `OrderController` ou em módulo próprio):

- `buildOrderItemsData(products)` — dada `[{id, quantity}]`, busca os produtos
  ativos e devolve os dados de `OrderItem` + o `total` correto
  (`price * quantity`). Substitui a lógica duplicada e corrige o bug do total.
- `formatOrderForSocket(order)` — formata um `Order` (com `table` e
  `order_items.product`) no shape `ICreatedOrderSocket`. Hoje está duplicado em
  `create` e `update`.

**Endpoints (todos `ensureAuthenticated` + guard de role ADMIN):**

| Método | Rota | Body | Efeito |
|--------|------|------|--------|
| `POST` | `/orders/admin` | `{ table_number, phone_number, products: [{id, quantity}] }` | Encontra/cria `User` por telemóvel → encontra `Table` → cria `Order` + itens → emite `order_created` |
| `PATCH` | `/orders/:id/items` | `{ products: [{id, quantity}] }` | Bloqueia se `Paid`. Em transação: substitui itens, recalcula `total`, emite `order_updated` |
| `PATCH` | `/orders/:id/status` | `{ status }` | Aceita qualquer `OrderStatus`. Atualiza estado, emite `order_updated` |

Notas:

- `POST /orders/admin` reutiliza `buildOrderItemsData` + a lógica de
  `order_number` (último + 1) já existente.
- O guard de role: middleware simples que lê `req.user` e exige `role==='ADMIN'`
  (carregar o user ou confiar no payload do token — seguir o padrão de `find`,
  que faz `findUniqueOrThrow` pelo id). Decisão de implementação: criar
  `ensureAdmin` que reutiliza o user já carregado.
- `PATCH /orders/:id/items`: a "lista final desejada" é a fonte de verdade —
  itens em falta são removidos, novos são criados, quantidades atualizadas. Numa
  `$transaction`.
- Validações com Zod (seguir padrão de `validators/`): telemóvel obrigatório e
  válido (pt-PT, como no login do cliente), `products` não vazio, quantidades > 0.

### Frontend (`jato-food`)

**Serviços** (`src/service/order.ts`): `createOrderAdmin`, `updateOrderItems`,
`updateOrderStatus`.

**Componentes shadcn a instalar:** `select`, `popover`.

**Componentes novos:**

- `ModalCreateOrder.tsx` — Dialog acionado por botão "Novo pedido" no topo da
  lista admin. Campos: Mesa, Telemóvel; seleção de produtos reutilizando o
  padrão de `ListProducts` (+/−); total a recalcular; botão flame "Criar
  pedido". Em sucesso, fecha (a lista atualiza via socket).
- `ModalEditOrder.tsx` — Dialog acionado por icon de lápis no card (só admin, só
  não-pago). Pré-preenche os itens atuais; mesma UI de seleção; guarda via
  `updateOrderItems`.
- `OrderStatusSelect.tsx` — `Select` (shadcn) com Preparing/Delivered/Paid,
  cores de `ORDER_STATUS_META`. Chama `updateOrderStatus`. Só admin.
- `OrderCustomerPopover.tsx` — icon (`Info`/`User`) + `Popover` com telemóvel,
  mesa, hora. Só admin.

**Componentes alterados:**

- `CartOrder.tsx` — barra de ações do card com: icon detalhes (popover), select
  de estado (substitui o badge estático para admin), icon editar (lápis).
  Mantém o visual do rebranding (flame/charcoal, cantos arredondados).
- `Order.tsx` / `app/admin/page.tsx` — alojar o botão "Novo pedido".

**Dados extra necessários no frontend:** o card precisa do telemóvel **mascarado**
do cliente. O `find` (e o formato do socket) passam a incluir um campo
`phone_number` já **mascarado pelo backend** (2 primeiros + 3 últimos, resto `•`).
Helper `maskPhone(phone)` no backend, aplicado em `formatOrderForSocket` e no
`find`. O número inteiro **nunca** sai do servidor. Adicionar o campo ao shape de
`IFindOrders`/sockets no frontend (string já mascarada).

### Realtime

Sem novos eventos. Os 3 endpoints emitem `order_created`/`order_updated`
existentes; o frontend já reage — isto garante a sincronização para cliente e
admin (decisão 7). **Atualização de payload:** como a resposta passa a incluir o
`phone_number` mascarado, o payload do socket também o inclui (atualizar
`ICreatedOrderSocket` e `formatOrderForSocket`, aplicando `maskPhone`).

## Fluxo de dados

**Criar manual:** Admin preenche modal → `POST /orders/admin` → find/create
User + create Order/items → `order_created` (admin + cliente) → lista atualiza.

**Editar itens:** Admin abre modal de edição → `PATCH /orders/:id/items` →
transação substitui itens + recalcula total → `order_updated` → card atualiza.

**Mudar estado:** Admin escolhe no select → `PATCH /orders/:id/status` →
`order_updated` → card atualiza.

**Ver detalhes:** click no icon → Popover lê dados já presentes no card (sem
request).

## Tratamento de erros

- Editar pedido `Paid` → backend devolve `AppError` ("Não é possível editar um
  pedido já pago"); frontend mostra toast.
- Telemóvel inválido / produtos vazios → erro de validação Zod; toast.
- Mesa inexistente → `AppError`; toast.
- Falha de rede em qualquer ação → toast de erro (padrão `sonner` já usado).

## Testes / verificação

- Backend: verificar os 3 endpoints (criar, editar itens, mudar estado) e o
  guard de admin; confirmar que o `total` fica correto (bug corrigido).
- Confirmar que editar `Paid` é rejeitado.
- Frontend: `tsc --noEmit` + `next build` limpos; screenshots dos novos
  componentes (modal criar, modal editar, select estado, popover) num preview
  como no rebranding.
- Confirmar que os controlos não aparecem para role cliente.

## Fora de âmbito (lotes seguintes)

- Lote 2: drawer de pagamento (agrupar por telemóvel, pagamento parcial, troco).
- Lote 3: dashboard financeiro (produtos vendidos, quantidades, valores,
  gráficos).
- Lote 4: notificações ao cliente a partir do card (mensagem personalizável).
- Editar mesa/telemóvel de um pedido existente.
