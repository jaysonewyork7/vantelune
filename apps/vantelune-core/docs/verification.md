# Vantelune Core — Documentation Verification

**Verification date:** 2026-12-08
**Method:** `browser.search` + `browser.open` against official documentation pages (Cloudflare Developers, Telegram `core.telegram.org`, NVIDIA `build.nvidia.com` / `docs.nvidia.com`, OpenAI Developers). No accounts created, nothing purchased, nothing deployed, no code written.
**Rule applied throughout:** a number is only stated as verified when it appeared on the official page actually opened (or, where marked, in an official-domain search snippet). Anything else is labelled "not stated on page checked" or "secondary source — re-check". Do **not** treat "not stated" as "unlimited" or "free".

> Scope note: pages were crawled 2026-12-07 (Cloudflare/Telegram crawls reported "less than a minute ago" on 2026-12-07 17:09 UTC); the NVIDIA `llms.txt` crawl was 2026-11-29. Vendors change limits without notice — re-check the linked pages before building against a value.

---

## 1. Cloudflare Workers — free tier

**Official URLs (verbatim, as opened):**
- Pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Limits: https://developers.cloudflare.com/workers/platform/limits/

**Verified on the official pricing page (opened 2026-12-08):**

| Item | Workers Free | Workers Paid (Standard) |
|---|---|---|
| Requests | **100,000 per day** | 10 million included/month, then **$0.30 per additional million** |
| CPU time | **10 ms per invocation** | 30 million CPU ms included/month, then $0.02 per additional million CPU ms; max 5 min per invocation (default 30 s); Cron up to 15 min for intervals ≥ 1 hour |
| Duration (wall clock) | No charge for duration | No charge or limit for duration |
| Data transfer / egress | "There are no additional charges for data transfer (egress) or throughput (bandwidth)" | Same |
| Paid plan base price | $0 | **Minimum $5 USD/month per account** |

**Verified on the official limits page (opened 2026-12-08):**
- Requests Free: 100,000/day; Paid: "No limit" (table value).
- CPU time Free: 10 ms; Paid: 5 min (table) — pricing page says default 30 s, configurable to 5 min.
- Memory per isolate: **128 MB** (both plans). Exceeding it returns Error 1102.
- Subrequests: **50/request Free**; 10,000/request Paid (up to 10M); 1,000 subrequests to internal services on Free.
- Simultaneous outgoing connections/request: 6 (both plans).
- Environment variables: 64/Worker Free, 128 Paid; 5 KB each.
- Worker size: **64 MiB uncompressed, both plans**; "There is no compressed size limit. Only the uncompressed bundle size counts."
- Worker startup time: 1 second.
- Number of Workers: 100 Free; 500 Paid (table shows "5001" — likely a footnote marker "500¹"; treat as 500, re-check).
- Cron Triggers per account: **5 Free**; 1,000 Paid.
- HTTP duration: no limit; Cron: 15 min; `ctx.waitUntil()` extends execution up to 30 s after response.
- Request body size: depends on the **domain's Cloudflare plan, not the Workers plan** — Free/Pro 100 MB, Business 200 MB, Enterprise up to 5 GB; over-limit returns 413.
- CPU time definition: "CPU time measures how long the CPU spends executing your Worker code. Waiting on network requests (such as `fetch()` calls, KV reads, or database queries) does **not** count toward CPU time." Average Worker ≈ 2.2 ms/request.
- Spending limit: a Workers spending limit can be configured to block new invocations at a threshold; it counts request + CPU charges after included usage, excludes the subscription fee, and can interrupt every Worker on the account.

**Quota-reached behaviour (official):**
- Daily requests: "Accounts on the Workers Free plan have a daily request limit of 100,000 requests, resetting at midnight UTC. When a Worker exceeds this limit, Cloudflare returns **Error 1027**." Fail-open route mode bypasses the Worker; fail-closed returns the 1027 error page.
- CPU: exceeding the limit returns **Error 1102** (`Worker exceeded resource limits`). The limits page adds: "Each isolate has some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit. If your Worker starts hitting the limit consistently, its execution will be terminated."
- KV/Hyperdrive free over-limit (pricing page footnotes): "If you exceed any one of these limits, further operations of that type will fail with an error." Daily limits reset 00:00 UTC.

**What remains unverified / warnings:**
- The 100,000/day cap is documented, but a third-party measurement (devops-daily.com, 2026-12-01) reported 225,027 requests in a day with **no** Error 1027. That is a single third-party experiment, **not** official guidance — do not design as if the cap is unenforced.
- Older guides quote "3 MB compressed Worker size". The current official limits page says 64 MiB uncompressed, no compressed limit. The 3 MB figure is **outdated — do not use it**.
- Workers Logs pricing changed 2026-12-01 (Observability pricing); not verified in detail for this task.

---

## 2. Cloudflare D1 — free tier

**Official URL (verbatim, as opened):**
- Pricing: https://developers.cloudflare.com/d1/platform/pricing/ (page footer: "Updated: 2026-10-30")
- Limits: https://developers.cloudflare.com/d1/platform/limits/ (page footer: "Updated: 2026-11-30") — **the limits table itself did not render in the fetched text** (only footnotes were returned), so per-database/per-query limits below are marked secondary.

**Verified on the official D1 pricing page (opened 2026-12-08):**

| Item | Workers Free | Workers Paid |
|---|---|---|
| Rows read | **5 million / day** | First 25 billion / month included + $0.001 / million rows |
| Rows written | **100,000 / day** | First 50 million / month included + $1.00 / million rows |
| Storage | **5 GB (total)** | First 5 GB included + $0.75 / GB-mo |
| Databases | **10** | First 100,000 included + $0.10 per additional database/month |
| Egress / data transfer | No charge | No charge |
| Compute | Scale-to-zero; "You are not billed for hours or capacity units" | Same; D1 itself does not charge for additional compute (Workers querying D1 are billed under Workers pricing) |

**Definitions verified on the same page:**
- Rows read = rows scanned, regardless of row size; a full table scan of 5,000 rows counts as 5,000 rows read. Filtering on an unindexed column still scans.
- Rows written = `INSERT`/`UPDATE`/`DELETE` rows; inserting 10 rows = 10 rows written. Each index touched by a write adds an additional written row.
- DDL (`CREATE`/`ALTER`/`DROP`) may contribute a mix of read and write rows.
- Row size / column count does not affect counting.
- Storage = sum of all databases in the account; tables and indexes both count.
- Free daily limits reset at **00:00 UTC**; monthly included usage resets on the subscription renewal date.
- "Will D1 always have a Free plan? Yes, the Workers Free plan will always include the ability to prototype and experiment with D1 for free."

**Quota-reached behaviour (official, D1 pricing FAQ):**
- "When your account hits the daily read and/or write limits, you will not be able to run queries against D1. D1 API will return errors to your client indicating that your daily limits have been exceeded."
- At the storage limit: "you will need to delete unused databases or clean up stale data before you can insert new data, create or alter tables or create indexes and triggers."
- "Upgrading to the Workers Paid plan will remove these limits, typically within minutes."
- Secondary sources add that enforcement tightened from 2026-09-01 (queries fail once the daily limit is passed) — **not verified on the official page opened; re-check the changelog before relying on the date**.

**What remains unverified:**
- Per-database size cap (secondary sources consistently say **500 MB Free / 10 GB Paid**), queries per Worker invocation (secondary: 50 Free / 1,000 Paid), 50 MB query-result limit (effective 2026-11-04 per a footnote on the limits page — the footnote rendered, the table did not), 2 MB per-row limit, 30 s per-query limit, and Time Travel retention (secondary: 7 days Free / 30 days Paid). These were **not** read on the official limits page in this check because the table did not render in the fetch. Do not put them in the README as verified; re-open https://developers.cloudflare.com/d1/platform/limits/ in a live browser and confirm.
- Paid-plan database count: official pricing says 100,000 included; at least one secondary source says 50,000 databases on Paid. **Contradiction — trust the official pricing page (100,000) and re-check.**

---

## 3. Cloudflare Workers Static Assets — free tier

**Official URL (verbatim, as opened):**
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ (page footer: "Updated: 2026-11-12")
- File-count/size limits verified on the Workers limits page: https://developers.cloudflare.com/workers/platform/limits/

**Verified:**
- **"Requests to static assets are free and unlimited."** (Static Assets billing page; also Workers pricing page footnote 3: "Requests to static assets are free and unlimited.")
- **"There is no additional cost for storing Assets."**
- Requests to the Worker script (e.g. SSR content) are billed according to Workers pricing.
- Static asset files per Worker version: **20,000 Free**; **100,000 Paid** (limits page; Paid requires Wrangler 4.34.0+ per secondary sources — not verified on the official page opened).
- Individual static asset file size: **25 MiB, both plans**.
- **Exception — Workers Caching:** "When Workers Caching is enabled, requests served from the Worker's cache are billed at the same per-request rate as requests that invoke the Worker. This includes requests to static assets" (pricing page footnote 4).
- **Exception — `run_worker_first`:** "When using `run_worker_first`, requests matching the specified patterns will always invoke your Worker script. If you exceed your free tier request limits, these requests will receive a **429 (Too Many Requests)** response instead of falling back to static asset serving. Negative patterns (beginning with `!/`) will continue to serve assets correctly."
- **Range requests:** "When a request for a static asset includes a `Range` header, Workers returns `200 OK` with the full file instead of `206 Partial Content`, and the response has no `Content-Range` or `Accept-Ranges` header." To serve byte ranges, route affected paths to the Worker with `run_worker_first` and return 206 via `env.ASSETS.fetch()`.

**Quota-reached behaviour:** static-asset requests themselves have no quota to exceed (free/unlimited, subject to the two exceptions above). Worker-script requests fall under the Workers Free 100,000/day cap (Error 1027 / 429 under `run_worker_first`).

**What remains unverified:**
- Total storage cap for assets (beyond per-file 25 MiB and per-version file count): **not stated on the page checked**. Do not assert a total-GB limit or "unlimited storage".
- Bandwidth/egress for static assets: the pricing page says no egress charges for Workers generally; no separate static-assets bandwidth figure was stated. Do not assert "unlimited bandwidth" as a separate verified claim.

---

## 4. Telegram Bot API — webhook, secret token, deduplication, message limits

**Official URLs (verbatim, as opened / searched):**
- Bot API reference (current version **Bot API 10.5**, 22 November 2026): https://core.telegram.org/bots/api
- Bots FAQ (limits + polling deduplication): https://core.telegram.org/bots/faq

**Verified on the official Bot API page (opened 2026-12-08):**

### `setWebhook`
- "Use this method to specify a URL and receive incoming updates via an outgoing webhook. Whenever there is an update for the bot, we will send an HTTPS POST request to the specified URL, containing a JSON-serialized Update. In case of an unsuccessful request (a request with response HTTP status code different from `2XY`), **we will repeat the request and give up after a reasonable number of attempts**." Returns `True` on success.
- Parameters: `url` (String, required; HTTPS URL; empty string removes the webhook), `certificate` (optional, self-signed), `ip_address` (optional), `max_connections` (1–100, **default 40**), `allowed_updates` (optional; empty list = all types except `chat_member`, `message_reaction`, `message_reaction_count`; if omitted, previous setting kept; does not affect updates created before the call), `drop_pending_updates` (optional bool), `secret_token` (optional).
- "You will not be able to receive updates using getUpdates for as long as an outgoing webhook is set up." (Webhook and polling are mutually exclusive.)
- **Ports supported for webhooks: 443, 80, 88, 8443.**
- `deleteWebhook` (optional `drop_pending_updates`) switches back to `getUpdates`. `getWebhookInfo` returns `WebhookInfo` (`url`, `pending_update_count`, `last_error_date`, `last_error_message`, `max_connections`, `allowed_updates`, …).

### `secret_token` / `X-Telegram-Bot-Api-Secret-Token`
- "If you'd like to make sure that the webhook was set by you, you can specify secret data in the parameter *secret_token*. If specified, the request will contain a header **'X-Telegram-Bot-Api-Secret-Token'** with the secret token as content."
- `secret_token`: "A secret token to be sent in a header 'X-Telegram-Bot-Api-Secret-Token' in every webhook request, **1–256 characters. Only characters `A-Z`, `a-z`, `0-9`, `_` and `-` are allowed.** The header is useful to ensure that the request comes from a webhook set by you."
- **Warning:** Telegram does **not** sign webhook payloads — there is no HMAC/signature header in the Bot API documentation. The secret token is a bearer-style shared secret echoed verbatim, not a signature over the body. Verify it with a constant-time comparison before parsing/trusting the body; if no `secret_token` was set, the header is not sent and nothing in the request authenticates Telegram. (The "no signature" point is corroborated by third-party webhook guides; the official page states only the header mechanism above.)

### Update deduplication
- **Polling (`getUpdates`):** "The getUpdates method returns the earliest 100 unconfirmed updates. To confirm an update, use the *offset* parameter … `offset = update_id of last processed update + 1`. All updates with *update_id* less than or equal to *offset* will be marked as confirmed on the server and will no longer be returned." (Bots FAQ.) Bot API note: "In order to avoid getting duplicate updates, recalculate *offset* after each server response."
- **Webhook:** the official page does **not** state an idempotency key or a deduplication guarantee. It states only that a non-2xx response is retried "a reasonable number of attempts" — i.e. **retries can deliver the same update more than once, and the handler must be idempotent on `update_id`**. There is no documented exactly-once delivery. Also: "updates … will not be kept longer than 24 hours" (FAQ, via secondary corroboration — the 24-hour retention was stated in the FAQ search result; treat the exact wording as to-re-confirm on https://core.telegram.org/bots/faq).
- No idempotency key exists for outgoing sends (`sendMessage` etc.) in the official reference — a retried send after a timeout can post twice. Record the returned `message_id` before retrying. (Corroborated by third-party review; the official page lists no idempotency parameter for `sendMessage`.)

### Message size limits (verified on official Bot API page)
- `sendMessage` `text`: **"1–4096 characters after entities parsing"**. Over-limit → HTTP 400 `Bad Request: message is too long`; Telegram does not truncate or split.
- **Unit warning:** the official page says "characters" without defining the unit (code point vs UTF-16 unit vs byte). Third-party measurement (2026-09-17, Bot API 10.3) found the count is Unicode code points, but that is **not** official. Safe engineering choice: chunk well below 4,096 (e.g. 4,000) and count conservatively (UTF-16 length over-counts astral-plane characters, so it is safe but wasteful).
- Media captions: **1,024 characters** (secondary sources, consistent; the 1,024 figure was not re-read on the official page in this check — mark as secondary).
- File uploads via bots: **50 MB per file** (FAQ; also stated on the Telegram Serverless SDK page: "a bot can currently upload up to 50 MB per file (and 10 MB for a photo)"). `sendMessage` itself is text-only.

### Sending rate limits (Bots FAQ, via search result from the official FAQ page)
- Single chat: avoid more than **1 message per second** (short bursts tolerated, then 429).
- Group: at most **20 messages per minute**.
- Bulk broadcast: about **30 messages per second**; over that → 429 with `retry_after` in `parameters`.
- Paid broadcasts (`allow_paid_broadcast: true`): up to **1,000 messages per second** at **0.1 Telegram Stars per message** above the free 30/sec (verified on the `sendMessage` parameter table on the official Bot API page).
- These FAQ numbers were read from the official FAQ search result, not from a full open of https://core.telegram.org/bots/faq in this session — re-confirm wording there before quoting in the README.

**What remains unverified:**
- The exact retry count / backoff schedule for failed webhook deliveries: official page says only "a reasonable number of attempts". **Not stated — do not invent a number.**
- Whether Telegram deduplicates webhook redeliveries: **not stated — assume duplicates are possible.**

---

## 5. Telegram Serverless / Mini Apps / shared backend

**Official URL (verbatim, as opened):**
- https://core.telegram.org/bots/serverless (machine-readable: `/bots/serverless.md`; latest change noted on the page: **6 October 2026**)
- Mini Apps reference: https://core.telegram.org/bots/webapps

**Finding: YES — Telegram Serverless is a real, officially documented product.** It is not a rumour. The official page opens:

> "Telegram Serverless lets you run backend code for your bot and Mini App **directly on Telegram's infrastructure** — no servers to provision, no containers to keep alive, no scaling to think about. You write plain JavaScript modules, deploy them with a single command, and Telegram runs them in a fast, isolated V8 sandbox that sits right next to the Bot API and a built‑in database."

**Verified on the official page:**
- Runtime: plain JavaScript modules in a `tgcloud/` folder (`endpoints/`, `handlers/`, `lib/`, `schema.js`); V8 isolate; **no npm packages, no filesystem, no network except through the SDK's `fetch`** ("At runtime, a module can see exactly two things: the platform SDK and the other modules in your project").
- Built-in database: **SQLite-backed**, Drizzle-style `table()` DSL, `schema.js` + two-step `push` / `migrate` flow. "The database persists between invocations."
- Bot API access: via the SDK (`api`, e.g. `api.sendMessage(...)`) with no credentials to wire up.
- CLI: `@tgcloud/cli` (`npm create @tgcloud/bot`, `npx tgcloud push/migrate/run/status/diff/pull/fetch/reset/webhook`); Node.js 18+. Enable in @BotFather → bot → **Serverless**; CLI access token is separate from the bot API token, form `app<id>:<secret>`.
- Mini App hosting (added **6 October 2026**): "The build output of your Mini App's front‑end is deployed together with the bot and served at `https://app<app_id>.tgcloud.ai/`."
- Mini App endpoints: functions in `endpoints/` called from the Mini App with `Telegram.WebApp.Serverless.call(name, input, callback)`; the platform validates the Mini App's `initData` before running the endpoint (a call without valid init data gets 401), so `ctx.initData.user` is the authenticated caller.
- Handlers: one file per Telegram update type (`handlers/message.js`, `handlers/callback_query.js`, …); "An update with no matching handler is simply ignored."
- `tgcloud webhook` command: the platform manages the webhook for you — "you never point it anywhere by hand".
- Stated as ideal for "Conversational AI Bots that need to store per‑user state in a database" and "Mini App Backends that store user data and serve dynamic content".

**Can it access an external shared backend? — YES, via outbound HTTP, with limits:**
- Verified: "`fetch` is a `fetch`‑like client for calling the outside world — third‑party APIs, webhooks, anything over HTTP." Example in the docs calls `https://api.example.com/users`. Streaming bodies are supported ("how you consume server‑sent events or token‑by‑token output from AI APIs").
- **Constraint:** "The **total response is capped at 30 MB**." File uploads to Telegram via the SDK: 50 MB per file, 10 MB per photo.
- So a Serverless bot **can** call an external shared backend (e.g. the Vantelune Core Cloudflare Worker / NVIDIA API) over HTTPS. What was **not** found on the page: any documented way to share the Serverless built-in SQLite database with an external backend, or to connect an external backend directly into the Serverless database. The database is presented as per-bot ("your bot's database"). If Vantelune Core needs one shared conversation store across web + Telegram, the shared store should live in the external backend (e.g. D1), with Serverless acting as a thin caller — that architecture is consistent with the docs, but the docs do not themselves bless a specific shared-DB pattern.

**What remains unverified / explicit warnings:**
- **Pricing / free tier / quotas: NOT STATED on the page checked.** The word "free" does not appear on the Serverless page as fetched. A third-party report (Dec 2026) says the infrastructure "was presented as free, but long-term quotas and resource usage terms have not been specified in detail". **Do not assert that Telegram Serverless is free, unlimited, or permanently free.** No CPU-time, invocation, storage-size, or request-rate numbers were found on the official page.
- No SLA, no published execution-time limit, and no per-bot database size limit were found on the page checked. **Not stated — do not invent.**
- Early-access / availability: the page instructs enabling it in @BotFather and the docs were live since at least July 2026 (third-party), with a public push at a 2 December 2026 conference. Whether every bot can enable it without an invite was **not verified** — check @BotFather before assuming availability.
- Mini App origin hardening (Bot API 10.2, 14 July 2026): "Hardened the security of Mini Apps by disallowing the usage of Mini App methods from origins different from the original Mini App domain" (auto-enabled 20 July 2026; opt-out via @BotFather). Relevant if the Mini App is hosted anywhere other than its own domain.

---

## 6. NVIDIA Build / NIM API

**Official URLs (verbatim, as opened):**
- API catalogue (llms.txt): https://build.nvidia.com/llms.txt (crawled 2026-11-29)
- NIM API reference (VLM): https://docs.nvidia.com/nim/vision-language-models/1.5.0/api-reference.html
- API-key settings (cited by the catalogue, not opened): https://build.nvidia.com/settings

**Verified on official NVIDIA pages:**
- **Base URL:** `https://integrate.api.nvidia.com/v1`
- **Auth:** Bearer token — `Authorization: Bearer $NVIDIA_API_KEY`; key generated at https://build.nvidia.com/settings. (The llms.txt example uses `$NVIDIA_API_KEY`; third-party guides report keys start with `nvapi-` — the `nvapi-` prefix was **not** verified on an official page in this check.)
- **OpenAI compatibility:** "All NIM model endpoints at `integrate.api.nvidia.com/v1` implement the OpenAI Chat Completions API. Point an existing OpenAI SDK client at `https://integrate.api.nvidia.com/v1` and set the model name." (llms.txt FAQ.)
- **Endpoint:** `POST /v1/chat/completions` (also `/v1/models`, `/v1/health/ready`, `/v1/health/live` per the NIM VLM API reference).
- **Example request (verbatim from llms.txt):**
  ```bash
  curl https://integrate.api.nvidia.com/v1/chat/completions \
   -H "Authorization: Bearer $NVIDIA_API_KEY" \
   -d '{"model":"nvidia/llama-3.1-70b-instruct","messages":[{"role":"user","content":"Hello"}]}'
  ```
  The model string `nvidia/llama-3.1-70b-instruct` is the **only** model name verified from an official source in this check. It is an example in the catalogue, not a recommendation. **Do not invent other model names or prices.**
- **Free trial:** "All models offer a free trial tier with **no credit card required**. Sign in to generate an API key." (llms.txt FAQ: "Which models are free?")

**What remains unverified / explicit warnings:**
- **Rate limit "up to 40 requests per minute (RPM) for most models, with no per-token billing"** appears in an official-domain (`build.nvidia.com`) FAQ search snippet, but that FAQ page was **not** opened in full in this session. Treat 40 RPM as **official-snippet, not fully verified**; confirm on build.nvidia.com (dashboard shows "your personal rate limit … in the top-right", per the same snippet) before designing around it.
- **"1,000 credits on signup (up to 5,000 on request)"** appears only in third-party guides. **Not verified on any official page checked — do not assert it.** The official llms.txt says only "free trial tier", with no credit number.
- **No per-token prices were found on any official page checked.** Third-party pages quote per-token prices (e.g. ~$0.50/$1.50 per 1M tokens for a Llama model, April 2026) — those are stale third-party figures. **Do not put any NVIDIA price in the README.** NVIDIA's own FAQ framing is rate-limit-based ("free to prototype with. Once you hit rate limits, see the Deploy section to use partner endpoints or deploy a NIM locally") — i.e. the hosted catalogue is positioned for prototyping, with production via partner endpoints or self-hosted NIMs.
- Which models are currently offered, their context windows, and whether a given model supports streaming / tool-calling: **not verified** — fetch `/models.md` from build.nvidia.com (per llms.txt: "Fetch /models.md — it lists all models … supports `?page=N`") at build time and copy the exact `publisher/model` id from the model card.
- Self-hosted NIM containers vs hosted catalogue are distinct offerings; this verification covers only the hosted `integrate.api.nvidia.com` catalogue.

---

## 7. OpenAI-compatible chat completions — generic adapter pattern

**Official URL (verbatim, from search results):**
- https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create
- Guide: https://developers.openai.com/cookbook/examples/how_to_format_inputs_to_chatgpt_models

**Verified pattern (OpenAI API reference, via search result; endpoint + shape corroborated by the NVIDIA catalogue above):**
- Endpoint: `POST https://api.openai.com/v1/chat/completions` (for OpenAI itself). Compatible providers keep the same path and swap the base URL (NVIDIA: `https://integrate.api.nvidia.com/v1`).
- Required body fields: `model` (string — the provider's model id) and `messages` (array, min 1 item).
- Message object: `role` (`system` / `developer` / `user` / `assistant` / `tool`) + `content` (string, or parts array for multimodal). Optional `name`.
- Common optional parameters: `temperature` (0–2), `top_p` (0–1), `max_tokens` (deprecated in favour of `max_completion_tokens`), `max_completion_tokens`, `stream` (boolean; streamed chunks are server-sent events), `tools` / `tool_choice`, `response_format`, `stop`, `frequency_penalty`, `presence_penalty`, `seed`.
- The API is **stateless**: the full conversation history must be sent on every call.
- Response (non-streaming): `{ id, object: "chat.completion", created, model, choices: [{ index, message: { role: "assistant", content }, finish_reason }], usage: { prompt_tokens, completion_tokens, total_tokens } }`. Read content via `choices[0].message.content`; `finish_reason` is `stop` or `length` (token cap hit).
- Auth (OpenAI): `Authorization: Bearer <key>`, `Content-Type: application/json`. Compatible providers use the same header with their own key.
- **Note:** OpenAI's reference now says "Starting a new project? We recommend trying Responses" — Chat Completions remains documented and is the compatibility surface NVIDIA (and most OpenAI-compatible providers) implement. The adapter should target Chat Completions, not the Responses API, for provider portability. Parameter support varies by model/provider — send only the subset the target provider documents.

**What remains unverified:**
- Per-provider deviations (which optional parameters NVIDIA NIM accepts/ignores, streaming support per model, error shapes): **not verified** — test against the live NVIDIA endpoint at build time; do not assume OpenAI parity beyond the request/response shape the catalogue asserts.

---

## Summary table (for the README author — reuse only the "Verified" rows)

| Service | Free-tier numbers (verified) | Quota-reached behaviour (verified) | Official doc URL |
|---|---|---|---|
| Cloudflare Workers | 100,000 req/day; 10 ms CPU/invocation; 128 MB/isolate; 50 subrequests/req; 64 MiB Worker (uncompressed); 5 cron triggers; 100 Workers | Error 1027 at daily cap (fail-open bypasses Worker, fail-closed shows error page); Error 1102 on CPU/memory; resets 00:00 UTC | https://developers.cloudflare.com/workers/platform/pricing/ · https://developers.cloudflare.com/workers/platform/limits/ |
| Cloudflare D1 | 5M rows read/day; 100K rows written/day; 5 GB storage total; 10 databases | Queries fail with "daily limits exceeded" errors until 00:00 UTC; storage cap blocks inserts/DDL until data deleted; upgrade removes limits "typically within minutes" | https://developers.cloudflare.com/d1/platform/pricing/ |
| Workers Static Assets | Asset requests **free and unlimited**; no storage charge; 20,000 files/version; 25 MiB/file | No quota on asset requests; Worker-script requests count toward 100K/day (429 under `run_worker_first`); cached asset requests are billed if Workers Caching is on; `Range` returns 200 + full file, not 206 | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| Telegram Bot API | No per-message price stated; send limits ≈1 msg/s/chat, 20/min/group, ~30/s bulk (FAQ); `sendMessage` text 1–4,096 chars after entity parsing | Non-2xx webhook → retried "a reasonable number of attempts", then given up; over-limit sends → 429 with `retry_after`; over-long text → 400 | https://core.telegram.org/bots/api · https://core.telegram.org/bots/faq |
| Telegram Serverless | **No pricing/quota numbers stated on the official page checked — do not claim free/unlimited** | Not stated on the page checked | https://core.telegram.org/bots/serverless |
| NVIDIA NIM (hosted) | Free trial tier, no credit card (no credit number verified); base `https://integrate.api.nvidia.com/v1`; Bearer auth; `POST /v1/chat/completions` | Rate-limited (official-snippet figure: up to 40 RPM most models — confirm on dashboard); beyond that, NVIDIA points to partner endpoints / self-hosted NIM | https://build.nvidia.com/llms.txt · https://docs.nvidia.com/nim/vision-language-models/1.5.0/api-reference.html |
| OpenAI-compatible pattern | — (provider-dependent) | Provider-dependent; `finish_reason: "length"` = output token cap hit | https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create |

---

## Contradictions between sources

1. **Worker size:** older guides / third-party pages quote "3 MB compressed". Current official limits page: **64 MiB uncompressed, no compressed limit**. Trust the official page; the 3 MB figure is outdated.
2. **Workers daily cap enforcement:** official docs say Error 1027 past 100,000/day. A third-party measurement (devops-daily.com, 2026-12-01) observed 225,027 requests with no Error 1027, and CPU overruns sometimes tolerated before Error 1102. The official page itself notes "some built-in flexibility" for infrequent CPU overruns. **Do not design as if the caps are unenforced** — the documented behaviour is the contract.
3. **D1 Paid database count:** official pricing page says 100,000 included; a secondary source says 50,000. Trust the official page.
4. **D1 per-database cap / query limits:** secondary sources agree (500 MB Free, 10 GB Paid; 50 queries/invocation Free) but the official limits table did not render in this check, so these are **unconfirmed here**, not contradictions — re-check live.
5. **Telegram message-length unit:** official page says "1–4096 characters after entities parsing" with no unit defined; third-party sources variously claim UTF-16 units, bytes, or code points (one measured experiment concludes code points). **Official text is ambiguous — chunk conservatively.**
6. **NVIDIA free tier:** official llms.txt says only "free trial tier, no credit card required". Third-party guides assert "1,000 credits" and "40 RPM". The 40 RPM figure also appears in a build.nvidia.com FAQ snippet; the credits figure does not appear in any official source found. **Do not assert the credits figure.**
7. **Telegram Serverless "free":** third-party coverage describes it as presented as free; the official documentation page states no price, no free tier, and no quotas at all. **"Free" is unverified — do not assert it.**
8. **Workers Paid CPU:** limits-page table says "5 min"; pricing page says "max 5 min per invocation (default: 30 seconds)". Not a contradiction — default vs maximum — but quote both halves.
9. **Number of Workers (Paid):** limits table rendered as "5001" — almost certainly "500" + footnote marker "1". Treat as 500 pending re-check, not 5,001.

---

## Open items for the README author / next verification pass

- [ ] Re-open https://developers.cloudflare.com/d1/platform/limits/ in a live browser and confirm: 500 MB / 10 GB per-database caps, queries-per-invocation, 50 MB result cap, row-size and per-query time limits.
- [ ] Re-open https://core.telegram.org/bots/faq and confirm the 1 msg/s, 20/min, 30/s figures and the 24-hour update retention wording verbatim.
- [ ] Confirm NVIDIA's personal rate limit on the build.nvidia.com dashboard and whether the 40 RPM figure applies to the chosen model; fetch `/models.md` and copy the exact model id.
- [ ] Check @BotFather → Serverless availability (invite-gated or open) and any quota/pricing notice shown there.
- [ ] Confirm the Telegram caption limit (1,024) on the official Bot API page (it appears in `sendPhoto` etc., not re-read here).
- [ ] Decide the shared-store architecture explicitly: Serverless can call the external backend via SDK `fetch` (30 MB response cap), but no documented shared access to its built-in SQLite DB was found — plan the single source of truth in D1 (external backend), not in Telegram's DB.
