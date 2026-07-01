# Web Push (backend) — Design

**Data:** 2026-07-01
**Repo:** jato-food-backend
**Escopo:** Backend para enviar Web Push notifications ao cliente. Frontend (Service Worker, manifest PWA, subscrição no browser) fica para um brainstorm/spec separado no repo `jato-food`.

## Objetivo

Permitir que uma notificação chegue ao telemóvel do cliente (mesmo com o app/browser fechado) quando o admin envia uma mensagem manual a partir do card de um pedido. Hoje isso só funciona em tempo real via Socket.IO (`notifyClientSocket`), que exige o cliente ter um socket aberto. Web Push preenche esse buraco.

Usa o protocolo Web Push padrão com **VAPID** (lib `web-push`). **Não** usa Firebase — sem conta externa, sem SDK Firebase, sem API keys de terceiros. As chaves VAPID são geradas uma vez e guardadas no `.env`.

## Escopo (decisões tomadas)

- **Gatilho:** apenas a notificação manual do admin — o fluxo existente `POST /notification` (`NotificationController.create`). Nenhum gatilho automático (status de pedido, novo pedido) nesta fase.
- **Multi-dispositivo:** um user pode ter várias subscriptions (vários dispositivos). Push é enviado para todas.
- **Subscriptions mortas:** ao receber `410`/`404` do push service, a subscription é **apagada** do DB imediatamente.
- **Desacoplamento:** socket e push são independentes. O envio de push é best-effort e nunca faz throw — não pode partir o endpoint do admin nem afetar a gravação da notificação no DB.

## Nota de plataforma (contexto de produto, não altera o backend)

- **Android / Desktop (Chrome, Edge, Firefox):** basta abrir o site no browser e aceitar a permissão. Sem instalação.
- **iOS / iPadOS (Safari):** exige **instalar o site como PWA** (Adicionar ao ecrã principal) e **iOS 16.4+**. Sem PWA instalado, a Push API é bloqueada pela Apple.
- **HTTPS obrigatório** em produção (exceto localhost) para Service Workers e Push API.

O backend é idêntico nos dois casos — só recebe uma subscription e envia push. A deteção de iOS e a UX de instalação do PWA são trabalho do frontend (`jato-food`).

## Arquitetura (Abordagem A — módulo dedicado)

Um módulo novo `src/app/utils/pushNotifications.ts` encapsula todo o `web-push`, espelhando como `websocket.ts` expõe `notifyClientSocket`. O `NotificationController.create` chama `notifyClientPush()` na linha logo a seguir ao `notifyClientSocket()`. Web-push fica isolado num só sítio, testável com mock.

## 1. Modelo de dados

Nova tabela `PushSubscription` (Prisma), espelhando o padrão de `Connections`:

```prisma
model PushSubscription {
  id       String @id @default(cuid())
  user_id  String
  endpoint String @unique          // URL única do push service (Google/Apple/Mozilla)
  p256dh   String                  // chave pública do cliente (encriptação)
  auth     String                  // segredo de autenticação do cliente

  created_at DateTime @default(now())

  user User @relation(fields: [user_id], references: [id])

  @@map(name: "push_subscriptions")
}
```

No `model User`, adicionar a relação inversa: `push_subscriptions PushSubscription[]`.

Decisões:
- `endpoint @unique` → re-subscrever o mesmo dispositivo faz *upsert* pelo endpoint, sem duplicar.
- `p256dh` e `auth` separados (formato que `web-push` espera).
- Vários registos por `user_id` = multi-dispositivo.
- Sem `updated_at`/`active` — subscriptions mortas são apagadas, não marcadas.

Gera migração Prisma `add_push_subscriptions`.

## 2. Configuração VAPID (.env)

Novas variáveis de ambiente:

```
VAPID_PUBLIC_KEY=<gerada uma vez>
VAPID_PRIVATE_KEY=<gerada uma vez>
VAPID_SUBJECT=mailto:ricardoslv688@gmail.com
```

- Chaves geradas **uma vez** via `npx web-push generate-vapid-keys`, copiadas para o `.env`. Nunca regeradas (se mudarem, todas as subscriptions existentes deixam de funcionar).
- `VAPID_PRIVATE_KEY` é secreta, fica só no backend. `VAPID_PUBLIC_KEY` é servida ao frontend via `GET /push/public-key`.
- `VAPID_SUBJECT` usa `mailto:` (o Firefox exige `mailto:`).
- Carregadas em `pushNotifications.ts` via `webpush.setVapidDetails(...)` no arranque.
- Não existe `.env.example` no repo; as variáveis são documentadas nesta spec.

## 3. Rotas / API

Novo router `src/app/routes/push.ts`, registado em `routes.ts` como `routes.use('/push', pushRouter)`. Controller singleton `PushController` (`getPublicKey`, `subscribe`, `unsubscribe`). Validação Zod em `validators/push.ts`. `user_id` vem sempre de `req.user.id`, nunca do body.

**`GET /push/public-key`** — auth `USER`, `ADMIN`
```json
{ "publicKey": "BGtkbcjr..." }
```

**`POST /push/subscribe`** — auth `USER`, `ADMIN`
```json
// body
{ "endpoint": "https://fcm.googleapis.com/...", "keys": { "p256dh": "...", "auth": "..." } }
// resposta: 201 { "success": true }
```
*Upsert* pelo `endpoint` (idempotente — re-subscrever o mesmo dispositivo não duplica).

**`DELETE /push/subscribe`** — auth `USER`, `ADMIN`
```json
// body
{ "endpoint": "https://fcm.googleapis.com/..." }
```
Apaga o registo desse endpoint (opt-out controlado pelo cliente).

## 4. Módulo de envio e integração

`src/app/utils/pushNotifications.ts`:

Inicialização (no import, uma vez):
```ts
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT,
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);
```

Função principal:
```ts
notifyClientPush({ user_id, payload }): Promise<void>
```
- Busca todas as `push_subscriptions` do `user_id`.
- Envia para cada uma com `webpush.sendNotification(sub, JSON.stringify(payload))` em paralelo (`Promise.allSettled`) — um dispositivo falhado não bloqueia os outros.
- `410`/`404` → apaga essa subscription do DB.
- Outros erros → só loga, não faz throw.

Formato do payload (o que o Service Worker recebe):
```json
{ "title": "JATO", "body": "<mensagem do admin>", "data": { "order_number": 42, "notification_id": "..." } }
```

Helper irmão `formatNotificationForPush` em `notificationHelpers.ts`, para simetria com `formatNotificationForSocket`.

Ponto de integração em `NotificationController.create`, logo após o socket:
```ts
await notifyClientSocket({ user_id: order.user_id, notification: payload });
await notifyClientPush({ user_id: order.user_id, payload: pushPayload });  // nova linha
```

Desacoplamento: se o push falhar, o socket já foi entregue e a notificação já está no DB. `notifyClientPush` engole os próprios erros (nunca faz throw) para não partir o endpoint do admin.

## 5. Estratégia de testes

Segue o padrão Jest existente (`test` unit + `test:int` integração) e o fluxo TDD do repo. `web-push` e `prisma` são mockados; nenhuma chamada real a push services.

**Unitários:**

1. `formatNotificationForPush` — produz `{ title, body, data }` correto dado notification + order_number.
2. `notifyClientPush`:
   - Envia para todas as subscriptions do user.
   - User sem subscriptions → não chama `sendNotification`, não rebenta.
   - `sendNotification` devolve `410` → subscription apagada do DB.
   - `sendNotification` devolve `404` → subscription apagada do DB.
   - Outro erro (ex: `500`) → não apaga, só loga, não faz throw.
   - Uma subscription falha, outra tem sucesso → a boa é entregue (`allSettled`).

**Integração (rotas):**

3. `POST /push/subscribe` — cria subscription; re-subscrever mesmo endpoint faz upsert (não duplica); sem auth → 401.
4. `DELETE /push/subscribe` — remove a subscription do endpoint dado.
5. `GET /push/public-key` — devolve a chave pública.

Não se testa a lib `web-push` (terceiros) nem chamadas reais aos push services.

**Ordem de implementação (TDD):** teste falha → implementação → teste passa, módulo a módulo — helper, depois `notifyClientPush`, depois rotas, por fim ligar ao controller.

## Fora de escopo

- Frontend: Service Worker, `manifest.json`, deteção de iOS, UX de subscrição/permissão (repo `jato-food`).
- Gatilhos automáticos de push (status de pedido, novo pedido).
- Marcar subscriptions como inativas (decidiu-se apagar).
- Retry/fila para pushes falhados (best-effort).
