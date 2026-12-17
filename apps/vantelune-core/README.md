# Vantelune Core

Vantelune Core is an original AI chat app: a website, a Telegram bot, and an
optional team workspace, all served by one Cloudflare Worker with a D1
(SQLite) database. There are no accounts and no passwords — the website
identifies a browser by a server-issued guest cookie, and Telegram chats
are kept separate from website chats.

**Status: local development only. Nothing has been deployed, no remote
database has been created, and no real provider key or bot token has been
used.** Deployment is a deliberate, owner-approved step (see below).

**Verification date: 2026-12-08.** Free-tier numbers in this README are
taken from `docs/verification.md`, which was verified against official
documentation pages on 2026-12-08. Vendors change limits without notice —
re-check the linked pages before building against a value.

---

## Contents

- [Architecture — and why](#architecture--and-why)
- [Project layout](#project-layout)
- [Local setup](#local-setup)
- [Database: creation and migrations](#database-creation-and-migrations)
- [Provider configuration](#provider-configuration)
- [Demo / offline mode](#demo--offline-mode)
- [Telegram setup and webhook registration](#telegram-setup-and-webhook-registration)
- [Deployment](#deployment)
- [API reference](#api-reference)
- [Retention and deletion behaviour](#retention-and-deletion-behaviour)
- [Verified free-tier limits and costs](#verified-free-tier-limits-and-costs)
- [Known limitations](#known-limitations)
- [What is NOT implemented / not safe to enable yet](#what-is-not-implemented--not-safe-to-enable-yet)
- [Features needing owner credentials or approval](#features-needing-owner-credentials-or-approval)
- [Tests and local verification](#tests-and-local-verification)

---

## Architecture — and why

```
Browser / Telegram
      │
      ▼
Cloudflare Worker (src/index.ts) ── Static Assets (public/)
      │   routing, security headers, rate limits, guest cookies
      ├── lib/chat.ts            shared chat orchestration
      ├── lib/providers/         OpenAI-compatible + NVIDIA adapters
      ├── lib/db.ts              D1 data layer (parameterised SQL)
      ├── lib/validate.ts        input validation (roles, sizes)
      ├── lib/rate-limit.ts      in-memory token buckets
      ├── telegram/handler.ts    webhook, secret check, dedup, /commands
      └── workspace/             coordinator + specialists (drafts only)
              │
              ▼
        D1 database (SQLite) ── conversations, messages,
                                telegram_updates, workspace_runs,
                                prompt_proposals
```

**Why Cloudflare Workers + D1:**

- One deployable unit serves the website (Static Assets), the API, the
  Telegram webhook and the workspace — no separate backend server to run.
- D1 is SQLite with a familiar SQL surface; the whole schema is one
  migration file (`migrations/0001_init.sql`) that can be inspected.
- The Workers free tier (100,000 requests/day, verified — see below) is
  ample for a personal/small-team app, and static-asset requests are free
  and unlimited, so serving the frontend costs nothing on the free tier.
- All provider calls are server-side. API keys never reach the browser.

**Why this shape, not alternatives:**

- No framework and no build step for the frontend (`public/` is vanilla
  HTML/CSS/JS). The pages are small, have no dependencies to audit, and
  are served as static files.
- No user accounts. A guest cookie is enough for a personal chat app, and
  it avoids storing passwords or personal data beyond what the user
  types. The trade-off is that clearing the cookie loses access to saved
  conversations (see [Retention](#retention-and-deletion-behaviour)).
- The workspace agents are deliberately **draft-only**: they propose, a
  human approves. They cannot send, publish, buy, delete or change
  anything, and consequential decisions (hiring, credit, legal, medical,
  financial) get a draft outline plus a human-review notice instead of an
  answer.

---

## Project layout

| Path | What it is |
|---|---|
| `src/index.ts` | Worker entry point: routing, headers, JSON errors, optional-module loading |
| `src/lib/auth.ts` | Guest ids: server-issued `vl_guest` cookie, never trust client-supplied ids |
| `src/lib/chat.ts` | Chat orchestration: provider resolution, demo mode, history persistence |
| `src/lib/db.ts` | D1 access: conversations, messages, Telegram dedup |
| `src/lib/validate.ts` | API validation: roles, lengths, providers, ids |
| `src/lib/rate-limit.ts` | In-memory token-bucket rate limits |
| `src/lib/providers/` | `openai-compatible.ts` (any OpenAI-compatible API), `nvidia.ts` (NVIDIA NIM), `types.ts`, `index.ts` (registry) |
| `src/telegram/` | `handler.ts` (webhook entry), `client.ts` (sendMessage, 4096-char chunking) |
| `src/workspace/` | `coordinator.ts` (bounded runs, approval gate), `specialists.ts` (6 roles), `limits.ts` (hard caps) |
| `public/` | `index.html` + `app.js` (chat UI, safe Markdown renderer), `workspace.html` + `workspace.js`, `privacy.html`, `styles.css` |
| `migrations/0001_init.sql` | The whole D1 schema |
| `tests/` | Node built-in test runner (`node:test`), no extra framework |
| `docs/verification.md` | Verified free-tier numbers + official doc links (2026-12-08) |
| `wrangler.toml` | Worker config. **The D1 `database_id` is a placeholder** — see Deployment |
| `.env.example` | Placeholder variable names only, no real values |

---

## Local setup

Prerequisites: Node.js 22+ (tested with Node v24.22.1) and npm. No global
installs are needed; Wrangler and TypeScript are dev dependencies.

```bash
cd vantelune-core
npm install          # installs wrangler + typescript (dev only)
npm test             # 61 tests, Node built-in runner, no network
npm run typecheck    # npx tsc --noEmit — must be clean
```

For local development with a database and the Worker:

```bash
npm run db:migrate:local   # wrangler d1 migrations apply DB --local
cp .env.example .dev.vars  # then fill in ONLY what you need (see below)
npm run dev                # wrangler dev, http://localhost:8787
```

`.dev.vars` is git-ignored and read automatically by `wrangler dev`.
Never put real secrets in `wrangler.toml` or commit `.dev.vars`.

**Ports used locally:** `wrangler dev` defaults to `http://localhost:8787`
(`--port` to change it). The frontend is served from `public/` by Static
Assets in dev, so `/`, `/workspace` and the `/api/*` routes all work from
the one dev server. (`/workspace.html` 307-redirects to the clean URL
`/workspace`; both serve the same page.)

---

## Database: creation and migrations

The schema is a single migration, `migrations/0001_init.sql`:

- `conversations` — one row per saved conversation, owned by `owner_id`
  (the guest id, or `telegram:<chatId>` for Telegram). `channel` is
  `web` / `telegram` / `workspace`.
- `messages` — `role` is `user` / `assistant` only; deleted with the
  conversation via `ON DELETE CASCADE`.
- `telegram_updates` — `update_id` primary key, for webhook
  idempotency (Telegram may redeliver an update).
- `workspace_runs` — one row per workspace run.
- `prompt_proposals` — prompt-change drafts, `status` `pending` /
  `approved` / `rejected`, default `pending`. Nothing is ever applied
  automatically.

Local development:

```bash
npm run db:migrate:local
```

Remote (requires explicit owner approval — **do not run this casually**):

```bash
npx wrangler d1 create vantelune-core   # note the database_id it prints
# paste the real id into wrangler.toml, replacing the 00000000-... placeholder
npm run db:migrate:remote           # wrangler d1 migrations apply DB --remote
```

If you ever need to change the schema, add a new numbered migration in
`migrations/` — do not edit `0001_init.sql` after it has been applied
anywhere, or local and remote databases will disagree about what has run.

---

## Provider configuration

Providers are configured **only** through Worker environment variables /
secrets — never in code, never in the browser. At least one provider must
be configured for real replies; otherwise `/api/chat` returns 503 (or a
demo reply when `DEMO_MODE=true`).

| Variable | Meaning |
|---|---|
| `OPENAI_COMPATIBLE_API_KEY` | API key for any OpenAI-compatible chat-completions API |
| `OPENAI_COMPATIBLE_BASE_URL` | Base URL, e.g. `https://api.openai.com/v1` or another provider's base (no trailing `/chat/completions`) |
| `OPENAI_COMPATIBLE_MODEL` | Model id exactly as the provider names it |
| `NVIDIA_API_KEY` | NVIDIA API key (from https://build.nvidia.com/settings) |
| `NVIDIA_BASE_URL` | Optional; defaults to `https://integrate.api.nvidia.com/v1` |
| `NVIDIA_MODEL` | Model id exactly as NVIDIA names it, e.g. `nvidia/llama-3.1-70b-instruct` (the only model id verified from an official source — see `docs/verification.md`) |

Rules the code enforces:

- **No silent fallback.** If the client names a provider that is not
  configured, the request fails with 503. If no provider is named, the
  first configured provider wins (OpenAI-compatible, then NVIDIA).
- **The server never invents a model name.** A client-supplied `model`
  is only accepted when that provider is configured; the model used is
  the one from env unless the client overrides it.
- Provider error bodies are never returned to the client and never
  logged. A provider 429 / 5xx / network failure becomes a generic 502
  (`provider_unavailable`); a missing provider is 503
  (`provider_not_configured`). The adapter retries once (429, 5xx,
  network failure) and never retries other 4xx errors.
- Chat completions use the OpenAI-compatible shape
  (`POST {base}/chat/completions`, `model` + `messages`). NVIDIA NIM
  implements the same shape at `https://integrate.api.nvidia.com/v1`.

For local development, set these in `.dev.vars`. For production, set
them with `wrangler secret put <NAME>` (keys) or as Worker variables
(non-secret base URLs / model names) — never in `wrangler.toml`.

---

## Demo / offline mode

Set `DEMO_MODE=true` (in `.dev.vars` locally, or as a Worker variable)
to run Vantelune Core with **no provider at all**:

- `/api/chat` returns a clearly labelled reply:
  `[Demo reply — no AI provider is configured] …`. No provider is
  called and no message leaves the server.
- The workspace runs its demo path: each specialist returns a
  `[Demo — no provider configured]` draft.
- The Telegram bot replies with the same demo text.
- History saving still works in demo mode (the demo reply is saved like
  any other reply when `saveHistory=true`).

Demo mode is for trying the UI and the wiring without spending anything
or creating any account. It is **not** a substitute for a configured
provider, and demo replies must never be presented as model output —
they are labelled everywhere they appear.

With `DEMO_MODE` unset or `false` and no provider configured, chat
returns `503 provider_not_configured`.

---

## Telegram setup and webhook registration

What you need from the owner: a bot token from [@BotFather](https://t.me/BotFather)
and a webhook secret you choose yourself.

1. Create the bot with @BotFather and copy the bot token.
2. Choose a webhook secret: 1–256 characters, only `A-Z a-z 0-9 _ -`
   (Telegram's rule). Treat it like a password. Example generation:
   `openssl rand -hex 32` (64 hex chars — allowed characters, within
   the length limit).
3. Set the secrets on the Worker (never in `wrangler.toml` or git):
   ```bash
   wrangler secret put TELEGRAM_BOT_TOKEN
   wrangler secret put TELEGRAM_WEBHOOK_SECRET
   ```
   Locally, put them in `.dev.vars` instead.
4. Deploy the Worker first (see [Deployment](#deployment)), then register
   the webhook with Telegram, pointing at the deployed Worker:
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H 'Content-Type: application/json' \
     -d '{"url": "https://<your-worker-domain>/api/telegram/webhook",
          "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"}'
   ```
   Check it with `getWebhookInfo`. To stop the bot, call `deleteWebhook`
   (optionally with `drop_pending_updates: true`).

How the webhook works in this codebase:

- `POST /api/telegram/webhook` verifies the
  `X-Telegram-Bot-Api-Secret-Token` header with a constant-time
  comparison **before** parsing the body. No secret configured → 503;
  wrong/missing header → 401 with an empty body.
- Telegram does **not** sign webhook payloads — there is no HMAC. The
  secret token is a shared secret echoed in the header, not a signature.
  If no `secret_token` was set at registration, nothing in the request
  authenticates Telegram, so always set one.
- Every `update_id` is claimed in D1 (`telegram_updates`) **before** any
  reply is sent. Telegram retries non-2xx deliveries, so the same update
  can arrive twice; the second delivery returns
  `200 {"ok": true, "duplicate": true}` and is never replied to twice.
  (There is no idempotency key for outgoing `sendMessage` calls — a
  retried send after a timeout can post twice. The handler sends once
  and swallows send failures rather than retrying.)
- Commands: `/start`, `/help`, `/new` (clears the in-memory transcript),
  `/model` (shows configured providers). Any other text message is sent
  to the same shared chat logic as the website.
- Replies are split at 4,096 characters (`sendMessage` limit) and sent
  sequentially. Telegram rate guidance is ~1 message/second per chat;
  the handler rate-limits to 10 messages/minute per Telegram user
  (in-memory, per isolate — see limitations).
- **Telegram chats are isolated from website chats.** A Telegram chat is
  owned by `telegram:<chatId>`; a Telegram username is never treated as
  proof of website account ownership and no auto-linking is performed.
  History is off by default for Telegram (`saveHistory` is always
  false): multi-turn context lives only in an in-memory transcript
  (last 10 exchanges per chat, lost when the Worker isolate recycles)
  and `/new` clears it.

---

## Deployment

**Do not deploy without explicit owner approval.** Deployment creates
billable-adjacent resources (a Worker and a D1 database on the owner's
Cloudflare account) and publishes a public URL.

```bash
# 1. Create the remote D1 database (owner approval required).
npx wrangler d1 create vantelune-core
# 2. Paste the returned database_id into wrangler.toml, replacing
#    00000000-0000-0000-0000-000000000000. The placeholder WILL NOT WORK.
# 3. Apply migrations remotely.
npm run db:migrate:remote
# 4. Set secrets (keys and tokens are never in wrangler.toml).
wrangler secret put OPENAI_COMPATIBLE_API_KEY   # and/or NVIDIA_API_KEY
wrangler secret put TELEGRAM_BOT_TOKEN           # if using Telegram
wrangler secret put TELEGRAM_WEBHOOK_SECRET      # if using Telegram
# 5. Deploy.
npm run deploy   # wrangler deploy
# 6. Register the Telegram webhook (see above) if using Telegram.
```

`wrangler.toml` notes:

- `DEMO_MODE = "false"` is the only non-secret default. Set it to
  `"true"` deliberately if you want the deployed Worker to answer demo
  replies without a provider.
- `[assets]` serves `public/` as Static Assets with
  `not_found_handling = "single-page-application"`, so unknown paths
  fall back to the frontend instead of a Worker 404. API paths still
  return JSON 404s from the Worker.
- The Worker size and the asset counts are within the free-tier limits
  verified in `docs/verification.md` (64 MiB uncompressed Worker,
  20,000 files/version, 25 MiB/file).

---

## API reference

Base: the Worker URL (`http://localhost:8787` in local dev). All API
responses are JSON unless noted; errors are
`{ "error": "<code>", "message": "<safe text>" }` and never include a
stack trace or provider internals. Security headers (strict CSP,
`X-Frame-Options: DENY`, `frame-ancestors 'none'`, etc.) are set on API
responses.

| Method & path | Purpose |
|---|---|
| `GET /api/health` | `{ ok, version, providers: [{ id, status, model? }] }` |
| `GET /api/config` | Provider statuses + limits (`maxInputChars` 8000, `maxMessages` 50, `maxOutputTokens` 4000, `timeoutMs` 30000) + `saveHistory: false`. No secrets. |
| `POST /api/chat` | Chat. See below. |
| `GET /api/conversations` | `{ conversations: [...] }` — owned by the caller's guest cookie. |
| `GET /api/conversations/:id` | `{ conversation: { …, messages: [...] } }`. 404 for other owners. |
| `DELETE /api/conversations/:id` | Delete one owned conversation. 404 for other owners. |
| `DELETE /api/conversations` | Delete all owned conversations. Returns `{ ok, deleted: <n> }`. |
| `POST /api/telegram/webhook` | Telegram webhook (see above). |
| `POST /api/workspace/run` | Run the workspace coordinator. See below. |
| `GET /api/workspace/proposals` | `{ proposals: [...] }` — pending prompt-change drafts. |

### `POST /api/chat`

Request (JSON):

```json
{
  "messages": [{ "role": "user", "content": "Hello" }],
  "provider": "openai-compatible",
  "model": "some-model-id",
  "conversationId": "optional-uuid-from-a-previous-reply",
  "saveHistory": false,
  "stream": false,
  "maxOutputTokens": 4000
}
```

- `messages`: 1–50 entries, each `role` **`user` or `assistant` only**
  and `content` 1–8,000 chars. **`system` and `developer` roles are
  rejected with 400** — the client cannot inject instructions.
- `provider` (optional): `openai-compatible` or `nvidia`. Anything else
  is a 400. `model` (optional): non-empty string, max 256 chars.
- `saveHistory` (optional, default `false`): when true, the exchange is
  saved to the caller's conversation. `stream` (optional, default
  `false`): when true, the reply is streamed as SSE (see below).
- `maxOutputTokens` (optional, default 4000): integer 1–4000.

Response (non-streaming): `{ reply, provider, model, toolsUsed: [],
conversationId, demo? }`. `conversationId` is null unless history was
saved. Errors: 400 `invalid_request` / `invalid_json`, 429
`rate_limited`, 502 `provider_unavailable`, 503
`provider_not_configured`.

Response (streaming, `stream: true`): `Content-Type:
text/event-stream`. Events are `data: {"delta": "<text chunk>"}` (one
per provider token batch), then
`data: {"done": true, "provider": ..., "model": ..., "toolsUsed": [],
"conversationId": ...}`, then `data: [DONE]`. A provider failure
mid-stream is `data: {"error": "<code>", "message": "..."}`. The
frontend parser (`public/app.js`) accepts the `delta` field (and also
tolerates `reply` / `text` / `content` for robustness); `delta` is the
field the backend actually sends.

Rate limits (per IP + guest, in-memory token buckets): 20 chat
requests/minute, plus a tighter burst allowance of 5/minute for guests
without a cookie yet. Conversation endpoints: 60/minute. Webhook and
workspace endpoints: 120/minute.

### `POST /api/workspace/run`

Request: `{ "task": "...", "kind": "research|drafting|planning|support|meeting-notes|analysis", "provider": "openai-compatible|nvidia", "model": "..." }`.
`task` is required, max 8,000 chars; unknown `kind` falls back to
`analysis`. The `ownerId` field, if sent by the frontend, is ignored —
ownership uses the server-issued guest cookie.

Response: `{ ok: true, runId, status: "completed"|"partial"|"cancelled",
agents: [{ role, task, status, provider?, model?, result }],
combinedAnswer, toolsUsed, promptProposals: [{ id, text, status:
"pending" }] }`.

The coordinator picks at most 4 specialists for the kind, runs them in
a fixed sequence (no recursion, no spawning), and caps the run at 12
steps, 8 tool calls, 2 review passes and 120 seconds. Every specialist
call, review pass and tool call consumes step budget. Runs can be
cancelled (the frontend Stop button aborts the fetch; the server
reports `cancelled` with partial results). The coordinator never calls
a provider directly — the backend injects the shared provider layer as
its chat function; without a configured provider the run uses the
labelled demo path.

Prompt-change suggestions in agent output (lines starting with
`Prompt proposal: `) are saved to D1 as `pending` drafts and returned
in the response. They are **never applied automatically**; a human
reviews them via `GET /api/workspace/proposals`.

### Frontend pages

- `/` — chat UI. History is **off by default** (toggle in the sidebar);
  the conversation list, save and delete controls only appear when the
  user opts in.
- `/workspace` — team workspace UI: run a task, stop it, read the
  agents' drafts, review pending prompt proposals.
- `/privacy.html` — privacy notes page.

Model output is rendered with a safe Markdown subset
(`public/app.js`): HTML is escaped first, then `code`, `**bold**`,
`*italic*`, headings, lists, blockquotes and fenced code blocks are
rendered. Only `http(s)` links are linked (with
`rel="noopener noreferrer"`); `javascript:` / `data:` targets, `<script>`,
`<img onerror>`, `<svg onload>` and similar hostile input are escaped
and never become markup. See `tests/markdown.test.ts`.

---

## Retention and deletion behaviour

- **History is off by default.** The website only writes to D1 when
  the user turns history on (`saveHistory: true`) for a chat. With
  history off, messages are never stored — the reply is generated and
  forgotten.
- **Ownership is the guest cookie.** Conversations belong to the
  server-issued `vl_guest` cookie (1-year `HttpOnly`, `SameSite=Lax`).
  The `guestId` query parameter, if supplied, is never trusted. If the
  cookie is cleared (or the browser/profile changes), the saved
  conversations become inaccessible — there is no account to recover
  them with. This is by design for a no-accounts app; it is also a
  limitation to be aware of.
- **Deletion is real deletion.** `DELETE /api/conversations/:id`
  removes the conversation and its messages (`ON DELETE CASCADE`);
  `DELETE /api/conversations` removes all of the caller's
  conversations. There is no trash, no soft-delete and no undo.
- **Telegram:** no Telegram chats are saved to D1 by default. Context
  is an in-memory transcript (last 10 exchanges per chat) that is lost
  when the Worker isolate recycles; `/new` clears it immediately. Only
  `update_id` values are stored, for dedup.
- **Workspace:** runs are recorded in `workspace_runs`; prompt
  proposals stay `pending` until a human changes them (there is no
  approve/reject endpoint yet — see below). Agent output is drafts for
  human review, not verified fact, and is labelled as such in every
  response.
- **What the server logs:** the Worker logs only generic error names
  (never prompts, replies, keys or tokens). Cloudflare may retain
  request logs under its own policy; nothing in this repo changes that.

---

## Verified free-tier limits and costs

Source: `docs/verification.md`, verified against official documentation
pages on **2026-12-08**. Re-check the linked pages before relying on a
number — vendors change limits without notice.

| Service | Free tier (verified) | If the limit is hit (verified) | Official docs |
|---|---|---|---|
| Cloudflare Workers | 100,000 requests/day; 10 ms CPU per invocation; 128 MB memory per isolate; 50 subrequests/request; 64 MiB Worker (uncompressed); 100 Workers; 5 cron triggers/account | Error 1027 at the daily cap (resets 00:00 UTC); Error 1102 on CPU/memory overruns | https://developers.cloudflare.com/workers/platform/pricing/ · https://developers.cloudflare.com/workers/platform/limits/ |
| Cloudflare D1 | 5M rows read/day; 100,000 rows written/day; 5 GB storage total; 10 databases | Queries fail with "daily limits exceeded" errors until 00:00 UTC; storage cap blocks inserts/DDL until data is deleted | https://developers.cloudflare.com/d1/platform/pricing/ |
| Workers Static Assets | Asset requests **free and unlimited**; no storage charge; 20,000 files per Worker version; 25 MiB per file | No quota on asset requests. Worker-script requests count toward the 100k/day cap. Two exceptions: if Workers Caching is on, cached asset requests are billed like Worker requests; with `run_worker_first`, matching requests always invoke the Worker (429 past the cap) | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| Telegram Bot API | No per-message price stated. `sendMessage` text 1–4,096 chars. Rate guidance (Bots FAQ): ~1 msg/s per chat, 20/min per group, ~30/s bulk | Non-2xx webhook delivery is retried "a reasonable number of attempts", then given up. Over-limit sends → 429 with `retry_after`. Over-long text → 400 | https://core.telegram.org/bots/api · https://core.telegram.org/bots/faq |
| Telegram Serverless | **No pricing or quota numbers stated on the official page checked — do not claim it is free.** It is a real, documented product (V8 isolates, built-in SQLite, SDK `fetch` to external backends, 30 MB response cap) | Not stated on the page checked | https://core.telegram.org/bots/serverless |
| NVIDIA NIM (hosted) | Free trial tier, no credit card required (no credit number verified). Base `https://integrate.api.nvidia.com/v1`, Bearer auth, `POST /v1/chat/completions`. Only verified example model: `nvidia/llama-3.1-70b-instruct` | Rate-limited (official-snippet figure: up to 40 RPM for most models — confirm on the dashboard); beyond that NVIDIA points to partner endpoints / self-hosted NIMs. **No per-token prices were found on any official page checked — do not quote NVIDIA prices** | https://build.nvidia.com/llms.txt · https://docs.nvidia.com/nim/vision-language-models/1.5.0/api-reference.html |

Paid Workers (for reference, verified 2026-12-08): $5/month minimum,
10M requests/month included then $0.30 per additional million; 30M CPU
ms/month included. D1 paid: first 25B rows read/month and 50M rows
written/month included, then $0.001 / $1.00 per million respectively;
first 5 GB storage included.

Things **not** verified and therefore **not** claimed here: per-database
D1 size caps, queries-per-invocation limits, D1 Time Travel retention,
Telegram's exact webhook retry count/backoff, the 1,024-char media
caption limit, NVIDIA's "1,000 credits on signup" (third-party only),
and whether Telegram Serverless is invite-gated. See
`docs/verification.md` for the full list of open items.

---

## Known limitations

- **Rate limits are per-isolate, not global.** The token buckets live
  in one Worker isolate's memory; Cloudflare runs many isolates, so a
  determined client can exceed them across isolates. They are an abuse
  guard, not a hard quota. A D1-backed (or Durable Object) limiter is
  the planned improvement.
- **No accounts, no recovery.** Clearing the guest cookie loses access
  to saved conversations. There is no password reset because there is
  no password.
- **Workspace proposals are not owner-scoped.** The `prompt_proposals`
  table has no `owner_id`, so `GET /api/workspace/proposals` lists all
  pending drafts. Treat the workspace page as a shared team surface,
  not a per-user inbox.
- **Workspace model override is not honoured end-to-end.** A `model`
  sent to `/api/workspace/run` is passed to the coordinator, but the
  injected chat function uses the provider adapter's env-configured
  model (the adapter interface has no per-call model override). The
  provider choice *is* honoured. The run result reports the provider /
  model the coordinator was given, which may differ from the model the
  adapter actually used — check `/api/config` for the effective model.
- **Telegram transcripts are in-memory only.** Multi-turn Telegram
  context is lost when the Worker isolate recycles, and `/new` is the
  only way to clear it deliberately.
- **Telegram webhook secret is a bearer secret, not a signature.**
  Telegram does not sign webhook payloads. The secret must be long,
  random and kept private; anyone who has it can forge webhook calls.
- **Streaming granularity depends on the provider.** When a provider
  is configured, the adapter requests a streamed completion and emits
  one SSE `delta` per provider chunk, so replies arrive token-by-token.
  In demo mode the whole reply is emitted as a single `delta`.
- **Web search in the workspace is a stub.** The coordinator's
  `searchTool` always reports unavailable — no search provider client
  is wired up, and a `SEARCH_API_KEY` in env is accepted but unused.
  The researcher says so in its output rather than pretending a search
  ran.
- **No approve/reject endpoint for prompt proposals.** Proposals can be
  listed (`GET /api/workspace/proposals`) and are returned in run
  results, but changing a proposal's status still requires direct D1
  access. Nothing is applied automatically, which is the safe default.
- **The frontend sends the whole message history on every chat call**
  (the chat-completions API is stateless). Long histories cost more
  tokens; the 50-message / 8,000-char caps bound this.
- **`/workspace.html` redirects to `/workspace`** (307, Static Assets
  clean-URL behaviour). Both serve the same page; link to `/workspace`.

---

## What is NOT implemented / not safe to enable yet

- **No deployment has happened.** The Worker, the remote D1 database
  and the webhook registration are all still to do, and need explicit
  owner approval.
- **No Telegram Serverless deployment.** Telegram Serverless is real and
  documented, and its SDK `fetch` could call this Worker as a shared
  backend — but no Serverless project exists, no pricing/quota is
  verified, and it is **not** claimed to be free. Do not enable it on
  the assumption that it costs nothing.
- **No Mini App.** The workspace and chat UIs are plain web pages, not
  Telegram Mini Apps. Mini App origin hardening (Bot API 10.2) would
  apply if one were added later.
- **No file uploads, images or voice.** The bot answers text only
  (media messages get a polite "text only" reply). The 50 MB bot file
  upload limit and 1,024-char caption limit are not used anywhere.
- **No tools, no function calling, no web access for the chat path.**
  `toolsUsed` is always `[]` in chat responses today. The workspace's
  only tool is the search stub above.
- **No admin panel, no user management, no analytics.** The only
  privileged knob is `ADMIN_TOKEN` (placeholder in `.env.example`),
  which is not wired to any endpoint yet.
- **No backups.** D1 Time Travel retention was not verified; there is
  no backup/export job. Export conversations before deleting anything
  important.
- **Do not enable `DEMO_MODE=true` in production** and present it as a
  real AI. Demo replies are labelled, but only if the UI that shows
  them is the one in this repo.

---

## Features needing owner credentials or approval

| Feature | Needs | Approval needed for |
|---|---|---|
| Real AI replies | `OPENAI_COMPATIBLE_API_KEY` (+ base URL + model) and/or `NVIDIA_API_KEY` (+ model) | Choosing the provider and its cost/rate-limit exposure; keys are the owner's |
| Telegram bot | Bot token from @BotFather + a webhook secret | Creating the bot, setting secrets, registering the webhook URL |
| Deployment | Cloudflare account access | `wrangler d1 create`, remote migration, `wrangler deploy` — creates remote resources |
| Telegram Serverless (future) | @BotFather → Serverless enablement, `@tgcloud/cli` token | Any Serverless project; pricing is unverified, so this is a decision, not a default |
| Prompt proposals applied | A human reviewer | Applying a proposal to a live prompt — there is deliberately no automatic path |
| Raising workspace limits | Env overrides (`WORKSPACE_MAX_*`) | Overrides can only *lower* limits; raising a hard cap requires a code change and a review, by design |

---

## Tests and local verification

```bash
npm test           # node --test tests/*.test.ts (Node built-in runner)
npm run typecheck  # npx tsc --noEmit
```

Tests import the real modules wherever feasible. Where Workers/D1
globals are needed, they are mocked minimally and labelled in
`tests/helpers.ts` (`MockD1`: a minimal `D1Database` stand-in backed by
Node's built-in `node:sqlite`, applying the **real** migration SQL; a
mock `fetch` for provider/Telegram calls). The Markdown safety tests
re-host the real `escapeHtml` / `renderInline` / `renderMarkdown`
functions verbatim from `public/app.js` with a stub document that
records every `innerHTML` assignment. A tiny ESM loader
(`tests/loader.mjs`, registered via `tests/register.mjs`) maps the
source's standard `.js` import specifiers to `.ts` files so the tests
can run under plain Node; it is test-only and not shipped.

Coverage (61 tests, all passing as of 2026-12-08):

- (a) API validation + allowed roles: `system`/`developer` rejected,
  message count/size bounds, provider/model/option validation, id
  validation — at unit level and over HTTP (400s).
- (b) Provider failure / rate-limit handling with mocked `fetch`: 429
  → retryable 502, 500 → retryable 502, 400 not retried, network
  failure retried once then 502, SSE streaming deltas, no provider
  error body ever leaked, NVIDIA defaults.
- (c) Conversations via the real Worker entry point: save/list/get/
  delete round-trip, `{ conversations }` envelope, ownership
  isolation (another guest gets 404 and cannot delete), delete-all
  scoped to the caller.
- (d) Telegram webhook: no secret → 503, wrong/missing secret → 401,
  correct secret → 200 with exactly one `sendMessage`, duplicate
  `update_id` → `200 { duplicate: true }` with no second send,
  malformed body → 400, `/start` answered without a provider call.
- (e) Workspace: step/cancel/tool limits, hard caps not raisable by
  env, `requiresApproval` verb gate, consequential-decision guard,
  prompt proposals saved as `pending` and listable, override-attempt
  sanitisation, search stub honesty, demo run over HTTP.
- (f) Safe Markdown: hostile `<script>`, `<img onerror>`,
  `javascript:` links, `<svg onload>` / `<iframe>` are escaped and
  never become markup; `https` links are allowed with
  `rel="noopener noreferrer"`; legitimate bold/code/headings/lists
  still render; fenced code blocks carry raw text.

Local `wrangler dev` smoke test (2026-12-08, all real endpoints, no
remote resources, no real keys):

| Check | Result |
|---|---|
| `GET /api/health`, `GET /api/config` | 200, both providers `not_configured` |
| `POST /api/chat`, no provider, `DEMO_MODE` unset | 503 `provider_not_configured` |
| `POST /api/chat` with a `system` role | 400 `invalid_request` |
| `POST /api/chat`, `DEMO_MODE=true` | 200, labelled demo reply, `demo: true` |
| `POST /api/chat` with `stream: true` (demo) | SSE `data: {"delta": …}`, `data: {"done": true, …}`, `data: [DONE]` |
| Conversation save → list → get (2 messages: user + assistant) → delete → list empty | all 200, as expected |
| `POST /api/workspace/run` (no provider) | 200, `status: completed`, `[Demo — no provider configured]` drafts |
| `GET /api/workspace/proposals` | 200, `{ proposals: [] }` |
| `POST /api/telegram/webhook`, no secret configured | 503 `telegram_not_configured` |
| Same, secret configured, no header / wrong secret | 401 / 401 |
| Same, correct secret | 200 `{"ok": true}` |
| Same update re-sent (duplicate `update_id`) | 200 `{"ok": true, "duplicate": true}` |
| `/` and `/workspace` pages | 200 (`/workspace.html` 307-redirects to `/workspace`) |
| Workspace delegation end-to-end with a local mock provider (no real key) | `POST /api/chat` returned the mock reply; `POST /api/workspace/run` agents contained the mock reply — the injected chat function in `src/index.ts` reaches the coordinator |

---

## Licence / origin

Original code written for this project. No third-party chat app code
was copied. Dependencies are dev-only (Wrangler, TypeScript); the
runtime has no npm dependencies.
