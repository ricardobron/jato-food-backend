# Lote 4 — Notificações ao cliente

**Data:** 2026-07-01
**Âmbito:** Backend (`jato-food-backend`) + Frontend (`jato-food`)
**Assenta em:** Lote 3 (branch `lote3-financial-dashboard` em ambos os repos)

## Contexto

O JATO é uma app de pedidos de restaurante (Express + Prisma + Socket.IO no
backend; Next.js 14 + shadcn/ui no frontend). Lote 1 = gestão de pedidos; Lote 2
= drawer de pagamento; Lote 3 = dashboard financeiro. Este é o **quarto e último
lote**.

Hoje o admin não tem forma de comunicar com o cliente a partir de um pedido —
apenas a mudança de estado é implícita. Este lote acrescenta **notificações ao
cliente a partir do card do pedido**: o admin escreve uma mensagem
personalizável (com presets rápidos), que é **persistida** e entregue **em tempo
real** ao cliente desse pedido — toast ao vivo, um **sino** com contador de
não-lidas, e **feedback físico** (vibração + som, e notificação do sistema
quando o separador está aberto noutro plano). Na primeira visita, o cliente vê
um **aviso** sobre as notificações com informação legal.

### Estado atual relevante
- Schema: `User (phone_number, role)`, `Order (order_number, user_id, status)`,
  `Connections (socket_id, user_id)`. **Não existe** modelo de notificação.
- Backend: controllers em `src/app/controllers/`, routers em `src/app/routes/`
  (montados em `src/app/routes.ts`), helpers em `src/app/utils/`, validadores
  Zod em `src/app/validators/`, middleware `is([...])`.
- `websocket.ts`: `io` (Socket.IO server). Admins entram na room `admin`;
  clientes registam `Connections (socket_id, user_id)` na ligação. Helpers
  `createOrderSocket`/`updateOrderSocket` emitem para `['admin',
  ...userSocketIds]` resolvendo os `socket_id` via `Connections`.
- Frontend: `CartOrder.tsx` (card do admin, barra de ações gated por `isAdmin`:
  `OrderStatusSelect`, `ModalEditOrder`, `PaymentDrawer`, `ButtonOrderAction`).
  `Order.tsx` (partilhado admin+cliente) subscreve sockets e mostra toasts
  (`sonner`) via `useSocket()` (`@/context/SocketContext`). `HeaderClient.tsx`
  (barra do cliente com Logo/título/sign-out). shadcn tem `dialog`, `popover`,
  `input`, `button`, `label` — **falta `textarea`**.

## Decisões (do brainstorming)

1. **Persistência:** notificação **persistida** (`Notification`) **+** toast ao
   vivo. Se o cliente estava offline, vê ao voltar (via sino).
2. **Mensagem:** **presets rápidos + texto livre** (o preset preenche o campo,
   editável antes de enviar).
3. **Vista do cliente:** **sino** no `HeaderClient` com contador de não-lidas +
   painel com a lista (mais recentes primeiro); abrir marca como lidas.
4. **Aviso de 1ª visita:** popup gated por `localStorage` com mensagem + info
   legal (critérios de aceitação/RGPD) + botões "Ativar notificações" / "Fechar".
5. **Feedback ao receber:** **in-app sempre** (vibração via Vibration API +
   som sintetizado via Web Audio API) **+** **Web Notifications API** (notificação
   do SO quando `document.hidden` e permissão concedida). **Sem** Web Push /
   Service Worker (entrega com a app fechada fica fora de âmbito).
6. **Entrega dirigida:** o socket `client_notification` vai **apenas** aos
   sockets do cliente do pedido, **nunca** à room `admin`.

## Modelo de dados (alterações de schema)

Novo modelo `Notification`:

```prisma
model Notification {
  id       String  @id @default(cuid())
  user_id  String            // destinatário (cliente do pedido)
  order_id String            // pedido de origem (contexto)
  admin_id String?           // admin que enviou (req.user.id)
  message  String            // texto personalizado
  read     Boolean @default(false)

  created_at DateTime @default(now())
  updated_at DateTime @default(now()) @updatedAt

  user  User  @relation(fields: [user_id], references: [id])
  order Order @relation(fields: [order_id], references: [id])

  @@map(name: "notifications")
}
```

- `User` ganha `notifications Notification[]`; `Order` ganha
  `notifications Notification[]`.
- Migração Prisma aplicada via `DIRECT_URL=$DATABASE_URL npx prisma migrate
  deploy` (o ambiente usa só `DATABASE_URL`, como nos lotes anteriores).

## Backend

Novo router `src/app/routes/notification.ts` (montado como `/notification` em
`routes.ts`) + `NotificationController` + validador Zod:

- **`POST /notification`** — `is(['ADMIN'])`, body `{ order_id: string,
  message: string }` (Zod: `order_id` não-vazio; `message` `trim` não-vazio,
  `max 300`):
  1. Carrega o pedido; se não existir → `AppError`. Obtém `user_id`.
  2. Cria `Notification { user_id, order_id, admin_id: req.user.id, message,
     read: false }` (inclui `order.order_number` para o payload).
  3. Emite `client_notification` aos sockets do cliente (`notifyClientSocket`).
  4. Devolve a `Notification` criada (formato do socket).
- **`GET /notification`** — `is(['USER', 'ADMIN'])`: notificações do
  `req.user.id`, mais recentes primeiro, cada uma com `{ id, message, read,
  created_at, order_number }` (join a `Order`).
- **`PATCH /notification/read`** — `is(['USER', 'ADMIN'])`:
  `updateMany({ where: { user_id, read: false }, data: { read: true } })`.
  Devolve `{ updated: n }`.

**Socket (alteração a `websocket.ts`):** novo export

```ts
export const notifyClientSocket = async ({ user_id, notification }) => {
  const conns = await prisma.connections.findMany({ where: { user_id } });
  const socketIds = conns.map((c) => c.socket_id);
  io.to(socketIds).emit('client_notification', notification);
};
```

Emite **só** aos sockets do cliente (sem `admin`). Payload leve:
`{ id, message, order_id, order_number, created_at }`.

**Helpers (TDD, `src/app/utils/notificationHelpers.ts`):**
- `formatNotificationForSocket(notification, order_number)` → payload
  `{ id, message, order_id, order_number, created_at }` (função pura, testável).
  Reutilizado pela resposta do `POST` e pelo emit.

**Validador (`src/app/validators/notification.ts`):** `createNotificationValidator`
(Zod body acima).

## Frontend

### Serviço — `src/service/notification.ts`
- `sendNotification({ order_id, message })` (admin).
- `getNotifications(token)` → `INotification[]` (`{ id, message, read,
  created_at, order_number }`).
- `markNotificationsRead(token)` → marca todas as não-lidas como lidas.

### shadcn
- Adicionar `textarea` (campo da mensagem). Sem dependência nova.

### Admin — `NotifyClientModal` (`src/components/NotifyClientModal.tsx`)
- Botão "Notificar" na barra de ações do `CartOrder` (só `isAdmin`) → `dialog`.
- **Presets** (constante frontend, ex.: "O seu pedido está pronto 🍔", "Já vai a
  caminho", "Pode levantar ao balcão") que preenchem o `textarea` (editável).
- `textarea` com contador de caracteres (máx. 300) → "Enviar" →
  `sendNotification` + toast de confirmação; limpa/fecha ao enviar ou fechar.
- Integrado em `CartOrder.tsx` junto às outras ações admin.

### Cliente — `NotificationBell` (`src/components/NotificationBell.tsx`)
- No `HeaderClient` (só quando há `user` não-admin). Ícone `Bell` (lucide) +
  **badge** de contador de não-lidas (span estilizado).
- Mount: `getNotifications` → povoa lista + contador.
- Subscreve o socket `client_notification` (`useSocket`): prepend da nova
  notificação, incrementa o contador, mostra **toast**, e dispara o feedback
  (ver abaixo).
- Clicar abre um `popover` com a lista (recentes primeiro; não-lidas
  destacadas); abrir chama `markNotificationsRead` e zera o contador.

### Cliente — feedback (`src/lib/notificationFeedback.ts`)
Chamado pelo handler de `client_notification`:
- **Vibração:** `if ('vibrate' in navigator) navigator.vibrate([120, 60, 120])`.
- **Som:** beep curto **sintetizado** via Web Audio API (`AudioContext` +
  `OscillatorNode` com envelope de ganho) — **sem ficheiro de áudio**;
  `AudioContext` criado/retomado no primeiro gesto do utilizador (política de
  autoplay), tudo em try/catch.
- **Sistema:** se `document.hidden` **e** `Notification.permission ===
  'granted'` → `new Notification('JATO', { body: message })`. Com o separador
  visível, fica só o toast + vibração + beep (sem duplicar em notificação do SO).

### Cliente — aviso de 1ª visita (`src/components/NotificationNoticeModal.tsx`)
- Mostrado **uma vez**, gated por `localStorage` (chave `jato_notif_notice_v1`).
- Conteúdo: título "Esta aplicação envia-lhe notificações sobre o seu pedido",
  explicação curta, e uma secção de **info adicional (critérios de aceitação /
  RGPD)** — texto legal por defeito (a refinar por ti).
- Botões: **"Ativar notificações"** → `Notification.requestPermission()` + fecha;
  **"Agora não"** → fecha. Ambos gravam o flag no `localStorage`.
- Renderizado no fluxo do cliente (`ClientComponentPage`/`HeaderClient`), nunca
  no admin.

## Sincronização

`POST /notification` → cria `Notification` → `notifyClientSocket` emite
`client_notification` só aos sockets do cliente do pedido. O cliente atualiza o
sino em tempo real (contador + lista + toast + feedback). O estado persistido
garante que o cliente vê as notificações ao voltar, mesmo que estivesse offline.

## Testes / verificação

- **Backend:** helper `formatNotificationForSocket` (TDD); teste de integração
  de guarda (401 sem token) para `POST /notification`, `GET /notification`,
  `PATCH /notification/read`; migração Prisma (`Notification`) aplicada. Jest +
  Supertest (infra dos lotes anteriores). Sem impacto em `createPayment`/finance.
- **Frontend:** `npx tsc --noEmit` + `npx next build` limpos; screenshot de
  preview temporário (admin a enviar via `NotifyClientModal`; sino do cliente
  com contador + toast; popup de 1ª visita), apagado no fim.

## Fora de âmbito (futuro)

- **Web Push + Service Worker** (entrega com a app totalmente fechada, VAPID) —
  merece o seu próprio lote; limitações no iOS Safari.
- Notificações admin→admin ou broadcast a vários clientes numa só ação.
- Histórico/gestão de notificações do lado do admin.
- Editar / apagar / reenviar notificações já enviadas.
- Templates de preset geridos em backend (ficam como constante frontend).
- Anexos / imagens nas notificações.
