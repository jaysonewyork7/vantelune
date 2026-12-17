// Vantelune Core Telegram webhook handler.
//
// This is the Telegram front door for the main Cloudflare Worker. It
// verifies Telegram webhooks, de-duplicates retried updates, and routes
// commands / chat messages through the SAME shared chat logic the website
// uses (`../lib/chat.ts` via `runChat`) — it never calls an AI provider
// directly and never scrapes or proxies any consumer AI site.
//
// Key properties:
// - Telegram is isolated from the website: a Telegram chat is owned by
//   `telegram:<chatId>` and is never linked to a website account.
//   A Telegram username is NOT proof of website account ownership, and
//   no auto-linking is performed here (see README.md).
// - History is off by default: `saveHistory` is always false, so nothing
//   is written to the conversations/messages tables. Multi-turn context
//   is kept only in an in-memory transcript (see below) and /new clears it.
// - Idempotency: every update_id is claimed in D1 (`telegram_updates`)
//   BEFORE any reply is sent, so a Telegram retry can never produce a
//   second reply. Claim-before-process also means a failed send is not
//   retried by Telegram — the user just sends the message again.
// - The handler never throws: every failure path returns a Response
//   (200 for handled updates, 401 for a bad secret, 503 when Telegram
//   is not configured or D1 dedup is unavailable).

import { runChat } from "../lib/chat.js";
import type { ChatContext } from "../lib/chat.js";
import { recordTelegramUpdate, telegramUpdateSeen } from "../lib/db.js";
import { buildProviders, providerStatuses } from "../lib/providers/index.js";
import type { ProviderEnv } from "../lib/providers/index.js";
import type { ChatMessage } from "../lib/providers/types.js";
import { ProviderError } from "../lib/providers/types.js";
import { checkRateLimit, pruneBuckets } from "../lib/rate-limit.js";
import { DEFAULT_MAX_OUTPUT_TOKENS, MAX_MESSAGE_CHARS, validateChatBody } from "../lib/validate.js";
import { sendTelegramMessage } from "./client.js";

/**
 * Worker env for the Telegram webhook. This matches the interface the
 * backend wires in: DB, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and
 * OPENAI_COMPATIBLE_API_KEY (via ProviderEnv), plus the other provider
 * keys and DEMO_MODE the shared chat layer understands.
 *
 * NOTE: D1Database / ExecutionContext come from @cloudflare/workers-types,
 * which the backend agent owns in tsconfig.json.
 */
export interface TelegramEnv extends ProviderEnv {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  DEMO_MODE?: string;
}

/** Max Telegram messages per user per minute (in-memory token bucket). */
const TELEGRAM_RATE_LIMIT = { capacity: 10, refillPerMinute: 10 } as const;
/** Overall budget for one chat round-trip (shared chat + provider). */
const CHAT_TIMEOUT_MS = 30_000;
/** In-memory transcript cap: 10 exchanges (user + assistant). */
const MAX_TRANSCRIPT_MESSAGES = 20;
/** Stored assistant replies are truncated to the shared 8000-char cap. */
const MAX_STORED_REPLY_CHARS = MAX_MESSAGE_CHARS;

const START_TEXT =
  "Hello, I'm Vantelune Core — an AI chat app.\n\n" +
  "Send me any message and I'll reply. A few things to know:\n" +
  "- History is off by default: I don't save your Telegram chats.\n" +
  "- Your Telegram chats are separate from the Vantelune Core website. I can't see your web chats, and the website can't see these.\n" +
  "- Send /new any time to start a fresh conversation.\n" +
  "- Send /help to see all commands, or /model to see which AI provider is configured.";

const HELP_TEXT =
  "Vantelune Core commands:\n" +
  "/start — About Vantelune Core and how to chat\n" +
  "/help — This list\n" +
  "/new — Start a fresh conversation (forgets this chat's context)\n" +
  "/model — Show the configured AI provider and model\n\n" +
  "Any other message is sent to the AI as a chat message.";

const NEW_TEXT =
  "Started a fresh conversation. Previous context in this chat is forgotten — send your first message whenever you're ready.";

const TOO_LONG_TEXT =
  "That message is too long — please keep messages under 8000 characters and try again.";

const RATE_LIMIT_TEXT = (retryAfterSeconds: number): string =>
  retryAfterSeconds > 0
    ? `You're sending messages a bit quickly — please wait about ${retryAfterSeconds} seconds and try again.`
    : "You're sending messages a bit quickly — please wait a moment and try again.";

const UNSUPPORTED_MEDIA_TEXT =
  "I can only read text messages for now — please send your message as text.";

const UNKNOWN_COMMAND_TEXT =
  "I don't recognise that command. Send /help to see what I can do.";

interface TelegramUser {
  id: number;
  username?: string;
}

interface TelegramChat {
  id: number;
  type?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Best-effort constant-time string comparison. The Workers runtime has
 * no Node `timingSafeEqual`, so this compares every character (and the
 * lengths) without early exit. Secrets here are ASCII tokens, so
 * comparing UTF-16 code units is sufficient.
 */
function timingSafeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ac = i < a.length ? a.charCodeAt(i) : 0;
    const bc = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ac ^ bc;
  }
  return diff === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * In-memory per-chat transcript. This is the ONLY place Telegram
 * conversation context lives: it is never written to D1 (history is off
 * by default), it is keyed by chat id, and it is lost when the Worker
 * isolate recycles. That is intentional — durable Telegram history
 * requires an explicit owner decision to enable saving, which has not
 * been made. /new clears the transcript for a chat.
 */
const transcripts = new Map<number, ChatMessage[]>();

function getTranscript(chatId: number): ChatMessage[] {
  return transcripts.get(chatId) ?? [];
}

function pushToTranscript(chatId: number, ...messages: ChatMessage[]): void {
  const next = [...getTranscript(chatId), ...messages]
    .map((m) => ({
      role: m.role,
      content: m.content.length > MAX_STORED_REPLY_CHARS ? m.content.slice(0, MAX_STORED_REPLY_CHARS) : m.content,
    }))
    .slice(-MAX_TRANSCRIPT_MESSAGES);
  transcripts.set(chatId, next);
}

function clearTranscript(chatId: number): void {
  transcripts.delete(chatId);
}

function parseCommand(text: string): { command: string; args: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const firstToken = trimmed.split(/\s+/)[0] ?? "";
  const command = (firstToken.slice(1).split("@")[0] ?? "").toLowerCase();
  return { command, args: trimmed.slice(firstToken.length).trim() };
}

/**
 * List configured providers/models from env — only what is actually
 * configured, via the shared `providerStatuses()` view. A model name is
 * shown only when it comes from env; nothing is ever invented here.
 */
function modelListText(env: TelegramEnv): string {
  const configured = providerStatuses(buildProviders(env)).filter((s) => s.status === "configured");
  if (configured.length === 0) {
    return (
      "No AI provider is configured yet, so I can't chat right now.\n\n" +
      "The owner needs to set an AI provider key (for example OPENAI_COMPATIBLE_API_KEY) on the Worker. " +
      "If DEMO_MODE is enabled, I reply with demo responses instead."
    );
  }
  const lines = configured.map(
    (s) => `- ${s.id}${s.model ? `: ${s.model}` : " (model not named in configuration)"}`,
  );
  return `Configured AI provider${configured.length > 1 ? "s" : ""}:\n${lines.join("\n")}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("chat_timeout")), ms);
  });
  // The timer is cleared when the race settles. Note this does not cancel
  // the underlying chat call — it only stops waiting for it.
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Plain-language failure text for the user. Never a stack trace, never
 * a provider error body, never a secret.
 */
function chatFailureText(err: unknown): string {
  if (err instanceof Error && err.message === "chat_timeout") {
    return "That took too long — the AI didn't reply within 30 seconds. Please try again in a moment.";
  }
  if (err instanceof ProviderError) {
    if (err.status === 503) {
      return "Vantelune Core's AI provider isn't configured right now, so I can't reply. Please try again later.";
    }
    if (err.status === 429) {
      return "The AI provider is busy right now (too many requests). Please wait a moment and try again.";
    }
    return "Sorry — I couldn't reach the AI provider just now. Please try again in a moment.";
  }
  if (err instanceof Error && /429|rate limit/i.test(err.message)) {
    return "The AI provider is busy right now (too many requests). Please wait a moment and try again.";
  }
  return "Sorry — I couldn't reply just now. Please try again in a moment.";
}

/** Best-effort send: a failed Telegram send is logged generically and swallowed. */
async function safeSend(token: string, chatId: number, text: string): Promise<void> {
  try {
    await sendTelegramMessage(token, chatId, text);
  } catch {
    console.error("telegram webhook: sendMessage failed");
  }
}

/**
 * One ordinary text message -> shared chat -> Telegram reply.
 * Builds the request through the shared validator (8000-char cap,
 * user/assistant roles only), calls runChat with saveHistory=false and
 * the isolated owner id `telegram:<chatId>`, and appends the exchange
 * to the in-memory transcript only on success.
 */
async function handleChatMessage(env: TelegramEnv, chatId: number, text: string): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN as string;
  const ownerId = `telegram:${chatId}`;
  const messages: ChatMessage[] = [...getTranscript(chatId), { role: "user", content: text }];

  let body;
  try {
    body = validateChatBody({
      messages,
      saveHistory: false,
      stream: false,
      maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    });
  } catch {
    // Lengths were checked upstream, so this should not happen; stay safe.
    await safeSend(token, chatId, TOO_LONG_TEXT);
    return;
  }

  const chatCtx: ChatContext = {
    db: env.DB,
    providers: buildProviders(env),
    env,
    guestId: ownerId,
  };

  let reply: string;
  try {
    const outcome = await withTimeout(runChat(chatCtx, body), CHAT_TIMEOUT_MS);
    reply = outcome.reply;
  } catch (err) {
    await safeSend(token, chatId, chatFailureText(err));
    return;
  }

  pushToTranscript(chatId, { role: "user", content: text }, { role: "assistant", content: reply });
  if (!reply.trim()) {
    await safeSend(token, chatId, "I don't have a reply for that right now. Please try again.");
    return;
  }
  await safeSend(token, chatId, reply);
}

async function handleUpdate(env: TelegramEnv, update: TelegramUpdate): Promise<Response> {
  const token = env.TELEGRAM_BOT_TOKEN as string;

  // Edited messages are acknowledged but never answered: the original
  // update was already handled, and replying again would double-reply.
  if (update.edited_message) {
    return jsonResponse(200, { ok: true, ignored: "edited_message" });
  }

  const message = update.message;
  if (!message) {
    // e.g. callback_query, my_chat_member, channel_post: nothing to do.
    return jsonResponse(200, { ok: true, ignored: "unsupported_update" });
  }

  const chatId = message.chat.id;
  const userId = message.from?.id ?? chatId;
  const text = message.text ?? message.caption;

  if (!text || !text.trim()) {
    await safeSend(token, chatId, UNSUPPORTED_MEDIA_TEXT);
    return jsonResponse(200, { ok: true });
  }

  const parsed = parseCommand(text);

  // Plain text in a group is ignored without consuming rate-limit
  // budget: this bot is designed for direct chats, and answering every
  // group message would be noise. Commands below still work in groups.
  if (!parsed && (message.chat.type === "group" || message.chat.type === "supergroup")) {
    return jsonResponse(200, { ok: true, ignored: "group_text" });
  }

  // Rate limit: 10 messages/min per Telegram user (in-memory token
  // bucket from the shared limiter). LIMITATION: buckets live in one
  // Worker isolate's memory, so the limit is a per-isolate abuse guard,
  // not a hard cross-isolate quota — see src/lib/rate-limit.ts.
  pruneBuckets();
  const limit = checkRateLimit(`telegram:${userId}`, TELEGRAM_RATE_LIMIT);
  if (!limit.allowed) {
    await safeSend(token, chatId, RATE_LIMIT_TEXT(limit.retryAfterSeconds));
    return jsonResponse(200, { ok: true, rate_limited: true });
  }

  if (parsed) {
    switch (parsed.command) {
      case "start":
        await safeSend(token, chatId, START_TEXT);
        break;
      case "help":
        await safeSend(token, chatId, HELP_TEXT);
        break;
      case "new":
        clearTranscript(chatId);
        await safeSend(token, chatId, NEW_TEXT);
        break;
      case "model":
        await safeSend(token, chatId, modelListText(env));
        break;
      default:
        await safeSend(token, chatId, UNKNOWN_COMMAND_TEXT);
        break;
    }
    return jsonResponse(200, { ok: true });
  }

  if (text.length > MAX_MESSAGE_CHARS) {
    await safeSend(token, chatId, TOO_LONG_TEXT);
    return jsonResponse(200, { ok: true });
  }

  await handleChatMessage(env, chatId, text);
  return jsonResponse(200, { ok: true });
}

/**
 * Telegram webhook entry point, wired by the backend agent to
 * POST /api/telegram/webhook in src/index.ts.
 *
 * Order of checks:
 *  1. Configuration (secret/token/DB present) — else 503, no details.
 *  2. Secret-token verification — else 401 with an empty body.
 *  3. Body parse + update_id — else 400.
 *  4. D1 idempotency claim — duplicate update_ids return 200 early.
 *  5. Command / chat dispatch — always ends in 200 for handled updates.
 *
 * This function never throws. A 500 is returned only for a truly
 * unexpected failure; Telegram will retry, and the D1 claim (step 4,
 * made before any reply) stops the retry from double-replying.
 */
export async function handleTelegramWebhook(
  request: Request,
  env: TelegramEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  void ctx;
  try {
    if (request.method !== "POST") {
      return jsonResponse(405, { ok: false, error: "method_not_allowed" });
    }

    // (1) Not configured: no secret, no token, or no D1 binding.
    // Log nothing sensitive — not even which of the three is missing.
    if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN || !env.DB) {
      return jsonResponse(503, { ok: false, error: "telegram_not_configured" });
    }

    // (2) Verify Telegram's secret header (timing-safe compare).
    const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!secretHeader || !timingSafeEqual(secretHeader, env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response(null, { status: 401 });
    }

    // (3) Parse the update.
    let update: TelegramUpdate;
    try {
      const parsed: unknown = await request.json();
      if (!isRecord(parsed) || typeof parsed.update_id !== "number") {
        return jsonResponse(400, { ok: false, error: "bad_request" });
      }
      update = parsed as unknown as TelegramUpdate;
    } catch {
      return jsonResponse(400, { ok: false, error: "bad_request" });
    }

    // (4) Idempotency: claim the update_id in D1 before doing any work.
    // The table is created on first use so no migration is required for
    // Telegram to start working; the backend may move this into a
    // migration later. Uses the shared db.ts helpers (single source of
    // truth for the telegram_updates SQL). Telegram retries are
    // sequential — a retry only arrives after the first delivery
    // timed out — so check-then-record is safe here; if strict
    // atomicity is ever needed, recordTelegramUpdate should return the
    // INSERT's changed-row count instead.
    try {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS telegram_updates (update_id INTEGER PRIMARY KEY, received_at INTEGER NOT NULL)",
      ).run();
    } catch {
      return jsonResponse(503, { ok: false, error: "telegram_unavailable" });
    }
    try {
      if (await telegramUpdateSeen(env.DB, update.update_id)) {
        return jsonResponse(200, { ok: true, duplicate: true });
      }
      await recordTelegramUpdate(env.DB, update.update_id);
    } catch {
      return jsonResponse(503, { ok: false, error: "telegram_unavailable" });
    }

    // (5) Dispatch.
    return await handleUpdate(env, update);
  } catch {
    console.error("telegram webhook: unexpected error");
    return jsonResponse(500, { ok: false, error: "internal_error" });
  }
}
