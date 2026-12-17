# Vantelune Core — Telegram bot

Telegram front door for Vantelune Core, running as a webhook on the **main
Cloudflare Worker** (no separate Telegram deployment). The backend agent
wires it to `POST /api/telegram/webhook` in `src/index.ts`:

```ts
import { handleTelegramWebhook } from "./telegram/handler";

if (url.pathname === "/api/telegram/webhook") {
  return handleTelegramWebhook(request, env, ctx);
}
```

> Deployment status: **not verified by this module**. This code has not
> been deployed or end-to-end tested against the live Telegram API; the
> backend agent owns `wrangler.toml`, `src/index.ts`, and deployment.
> Nothing here claims a deployment succeeded.

## Files

| File | Purpose |
| --- | --- |
| `handler.ts` | Webhook verification, D1 idempotency, commands, chat routing. Exports `handleTelegramWebhook(request, env, ctx)`. |
| `client.ts` | `sendTelegramMessage(token, chatId, text)` — Bot API `sendMessage` with a 10 s timeout and splitting at 4096 chars. Also exports `splitTelegramMessage()` and `TELEGRAM_MAX_MESSAGE_LENGTH`. |
| `README.md` | This file. |

## How it works

1. **Verification.** If `TELEGRAM_WEBHOOK_SECRET` is set, the request
   must carry `X-Telegram-Bot-Api-Secret-Token` equal to it (compared
   without early exit, as close to constant-time as the Workers runtime
   allows — there is no Node `timingSafeEqual` in Workers). Mismatch →
   `401` with an empty body. If the secret, the bot token, or the `DB`
   binding is missing → `503 {"ok":false,"error":"telegram_not_configured"}`,
   with nothing sensitive logged.
2. **Idempotency.** Before any reply, `update_id` is claimed in D1 table
   `telegram_updates (update_id INTEGER PRIMARY KEY, received_at INTEGER)`.
   The table is created on first use (`CREATE TABLE IF NOT EXISTS`), so no
   migration is required; the backend may move it into a migration later.
   A repeated `update_id` returns `200 {"ok":true,"duplicate":true}` and
   is never answered twice. Claim-before-process means a Telegram retry
   after a crash cannot double-reply — but it also means a failed send is
   not retried by Telegram; the user just sends the message again.
   The claim uses the shared helpers in `../lib/db.ts`
   (`telegramUpdateSeen` / `recordTelegramUpdate`). Telegram retries are
   sequential (a retry only arrives after the first delivery timed out),
   so check-then-record is safe here.
3. **Dispatch.** Commands first, then ordinary text through the shared
   chat logic (`runChat` from `../lib/chat.ts`, `saveHistory: false`).
   The handler never throws: handled updates return `200`, auth/config
   failures return `401`/`503`, and a truly unexpected error returns
   `500` (Telegram retries; the D1 claim stops a double reply).
4. **Replies.** Plain text only (no `parse_mode`), split on paragraph /
   line / word boundaries at 4096 chars by `client.ts`.

## Commands

| Command | Behaviour |
| --- | --- |
| `/start` | Welcome: what Vantelune Core is, history off by default, Telegram is separate from the website, `/new` to start fresh. |
| `/help` | Command list. |
| `/new` | Start a fresh conversation (clears the in-memory transcript). |
| `/model` | Configured providers/models **only** — from the shared `providerStatuses()` view of env (currently `openai-compatible` and `nvidia`). A model name is shown only when env names one; nothing is invented. If nothing is configured, it says so. |
| anything else | Sent to the AI as a chat message. |

Non-text messages (photos, stickers, voice, …) get a short
"I can only read text messages for now" reply. Edited messages are
acknowledged but never re-answered. Plain text in groups is ignored
(commands still work); the bot is designed for direct chats.

## Chat, history, and identity — read this before changing it

- **Shared logic, not a second brain.** Telegram calls the same
  `runChat` the website uses, with the same provider resolution (no
  silent provider fallback; unconfigured provider → plain-language
  "isn't configured right now" message, never a stack trace or a
  provider error body). Telegram code never calls an AI provider
  directly and never scrapes/proxies any consumer AI site.
- **History is off by default.** `saveHistory` is always `false`, so
  nothing is written to the `conversations` / `messages` tables.
  Multi-turn context lives only in an **in-memory transcript** (last 10
  exchanges per chat, lost when the Worker isolate recycles). `/new`
  clears it. Durable Telegram history requires an explicit owner
  decision to enable saving — that decision has not been made.
- **Telegram is isolated from website accounts.** Conversations run
  under the owner id `telegram:<chatId>`. A Telegram username is **not**
  proof of website account ownership, and this module performs **no
  linking** between a Telegram chat and a website account. Cross-channel
  history / account linking requires a deliberate, owner-implemented
  code flow (for example, a user-initiated pairing code entered on the
  website) — that flow is **not implemented** here and must not be
  improvised. Do not link accounts based on matching usernames, names,
  or any Telegram-supplied field.

## Setup

### 1. Create the bot (BotFather)

1. In Telegram, open **@BotFather** and send `/newbot`.
2. Choose a display name (e.g. `Vantelune Core`) and a username ending in
   `bot` (e.g. `VanteluneCoreChatBot`).
3. BotFather replies with the bot token. **Copy it once and store it as
   a Worker secret — never commit it, never paste it into chat, code,
   or a ticket.**
4. Optional, recommended: in BotFather, `/mybots` → your bot →
   `Bot Settings` → `Group Privacy` — leave the default unless you
   plan to use the bot in groups (this module ignores group text).

### 2. Set Worker secrets

```bash
cd apps/vantelune-core   # from the repo root
npx wrangler secret put TELEGRAM_BOT_TOKEN
# paste the BotFather token when prompted (no echo)

# Webhook secret: any long random string; Telegram sends it back as a header.
openssl rand -hex 32
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
# paste the generated value when prompted
```

The AI provider key(s) are set the same way
(`OPENAI_COMPATIBLE_API_KEY`, and/or `NVIDIA_API_KEY`, plus the matching
`..._BASE_URL` / `..._MODEL` vars the provider adapters require). The
bot cannot chat until at least one provider is fully configured
(base URL + key + model) or `DEMO_MODE=true` is set for demo replies.

### 3. Register the webhook

Webhook URL pattern:

```
https://<worker-domain>/api/telegram/webhook
```

Replace `<YOUR_BOT_TOKEN>` and `<YOUR_WEBHOOK_SECRET>` below — never put
real values in a file or a shared message:

```bash
curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<worker-domain>/api/telegram/webhook",
    "secret_token": "<YOUR_WEBHOOK_SECRET>",
    "allowed_updates": ["message", "edited_message"],
    "drop_pending_updates": true
  }'
```

Expected response: `{"ok":true,"result":true,"description":"Webhook was set"}`.

Verify registration (shows the URL, pending update count, and any last
error Telegram saw delivering to the Worker):

```bash
curl "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getWebhookInfo"
```

Remove the webhook (Telegram then holds updates for polling instead):

```bash
curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/deleteWebhook" \
  -H "Content-Type: application/json" \
  -d '{"drop_pending_updates": true}'
```

### 4. Test

1. Send `/start` to the bot in Telegram — expect the welcome text.
2. Send `/model` — expect only the providers actually configured.
3. Send a normal message — expect an AI (or demo) reply.
4. Send `/new`, then a message — the bot treats it as a fresh conversation.
5. Negative checks:
   - `curl` the webhook URL without the secret header → `401`.
   - Re-deliver the same `update_id` (Telegram retries do this
     naturally after a timeout) → `200 {"ok":true,"duplicate":true}`,
     no second reply.

## Rotating credentials

**Bot token** (leaked, or periodic rotation):

1. In Telegram, open **@BotFather** → `/mybots` → your bot →
   `API Token` → `Revoke current token`. The old token stops working
   immediately; the bot goes silent until step 2 is done.
2. `npx wrangler secret put TELEGRAM_BOT_TOKEN` and paste the new token.
3. Re-register the webhook with the new token (step 3 above) — the
   webhook URL and secret are unchanged, but `setWebhook` must be
   called with the new token.
4. Verify with `getWebhookInfo` using the new token, then send `/start`.

**Webhook secret** (leaked, or periodic rotation):

1. Generate a new secret: `openssl rand -hex 32`.
2. `npx wrangler secret put TELEGRAM_WEBHOOK_SECRET` and paste it.
3. Re-run `setWebhook` with the **new** `secret_token`. The old secret
   is rejected from the moment the secret is updated, so do steps 2–3
   promptly; updates delivered in between are rejected with `401`
   and are **not** retried with the new secret (Telegram drops them
   after its retry window — resend if one is missed).
4. Verify with `getWebhookInfo` and send `/start`.

## Limits

| Limit | Value | Notes |
| --- | --- | --- |
| Messages per Telegram user | 10 / minute | In-memory token bucket (shared `src/lib/rate-limit.ts`). Per-isolate only — not a hard cross-isolate quota. Over the limit, the user gets a plain "sending a bit quickly" message. |
| Incoming message to chat | 8000 chars | Shared `MAX_MESSAGE_CHARS` from `src/lib/validate.ts`. Longer → "too long, please send something shorter", no chat call. |
| Telegram message size | 4096 chars / message | Enforced by Telegram; `client.ts` splits longer replies on paragraph/line/word boundaries. |
| Chat round-trip timeout | 30 s | `runChat` + provider call; on timeout the user gets a plain-language retry message. Sending a single message has its own 10 s timeout. |
| Transcript memory | 10 exchanges / chat | In-memory only, lost on isolate recycle. Never persisted to D1. |
| Update dedup | D1 `telegram_updates` | Survives restarts; claimed before processing. |
| Media | Text only | Photos/files/voice get a short explanatory reply. |
| Groups | Commands only | Plain group text is ignored. |

## Troubleshooting

- **Bot doesn't reply at all:** check `getWebhookInfo` — `last_error_message`
  shows delivery failures (e.g. `401 Unauthorized` means the secret in
  `setWebhook` doesn't match `TELEGRAM_WEBHOOK_SECRET`; a Worker
  exception shows as a 500). Check the Worker logs for
  `telegram webhook: ...` lines (generic — no secrets or message text).
- **`/model` says nothing is configured:** the provider needs base URL +
  key + model all set; a key alone is not "configured". Or enable
  `DEMO_MODE=true` for demo replies.
- **Replies stop mid-conversation:** the in-memory transcript was lost
  on an isolate recycle — expected; the bot continues, just without
  earlier context. Send `/new` to reset explicitly.
- **"You're sending messages a bit quickly":** the 10/min per-user
  limit; wait for the stated retry time.
- **Duplicate replies:** should not happen — a repeated `update_id`
  returns `duplicate: true`. If one is ever seen, check that the D1
  `telegram_updates` table exists and that `DB` is bound in
  `wrangler.toml`.

## Environment variables (read by this module)

| Variable | Required | Purpose |
| --- | --- | --- |
| `DB` | Yes (D1 binding) | Idempotency claims (`telegram_updates`); passed to `runChat`. |
| `TELEGRAM_BOT_TOKEN` | Yes | Bot API token (secret, via `wrangler secret put`). |
| `TELEGRAM_WEBHOOK_SECRET` | Yes | Secret Telegram sends in `X-Telegram-Bot-Api-Secret-Token`. |
| `OPENAI_COMPATIBLE_API_KEY` / `OPENAI_COMPATIBLE_BASE_URL` / `OPENAI_COMPATIBLE_MODEL` | For chat | OpenAI-compatible provider (via shared `buildProviders`). |
| `NVIDIA_API_KEY` / `NVIDIA_BASE_URL` / `NVIDIA_MODEL` | For chat | NVIDIA provider (via shared `buildProviders`). |
| `DEMO_MODE` | No | `true` → demo replies when no provider is configured. |

No new dependencies were added. No real bot token or secret appears
anywhere in this module.
