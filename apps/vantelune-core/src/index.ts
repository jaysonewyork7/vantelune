// Vantelune Core Worker entry point — routing, security headers, JSON errors.
// API contract (frontend, Telegram and workspace agents rely on this):
//   GET  /api/health                      -> { ok, version, providers[] }
//   POST /api/founder-command             -> parse a Founder command, propose a task (local only)
//   GET  /api/config                      -> limits + provider/model status (no secrets)
//   POST /api/chat                        -> JSON reply or SSE stream
//   GET  /api/conversations?guestId=      -> list owned conversations
//   GET  /api/conversations/:id           -> one conversation + messages
//   DELETE /api/conversations/:id         -> delete one (ownership checked)
//   DELETE /api/conversations            -> delete all owned
//   POST /api/telegram/webhook            -> Telegram handler module (if present)
//   POST /api/workspace/run               -> workspace coordinator module (if present)
//   GET  /api/workspace/proposals          -> pending prompt proposals (same module)
//
// Static frontend files in ./public are served by Workers Static Assets.

import { ensureGuestId } from "./lib/auth.js";
import { founderCommand, MAX_COMMAND_CHARS } from "./lib/founder-command.js";
import { runChat, runChatStream, type ChatContext } from "./lib/chat.js";
import {
  deleteAllConversationsOwned,
  deleteConversationOwned,
  getConversationOwned,
  listConversationsOwned,
} from "./lib/db.js";
import { buildProviders, DEFAULT_TIMEOUT_MS, providerStatuses } from "./lib/providers/index.js";
import type { ProviderId } from "./lib/providers/types.js";
import { ProviderError } from "./lib/providers/types.js";
import {
  CHAT_LIMIT,
  checkRateLimit,
  CONVERSATION_LIMIT,
  GUEST_BURST_LIMIT,
  pruneBuckets,
  WEBHOOK_LIMIT,
} from "./lib/rate-limit.js";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  MAX_INPUT_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  validateChatBody,
  validateConversationIdParam,
  ValidationError,
} from "./lib/validate.js";

const VERSION = "0.1.0";

export interface Env {
  DB: D1Database;
  DEMO_MODE?: string;
  OPENAI_COMPATIBLE_API_KEY?: string;
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_MODEL?: string;
  NVIDIA_API_KEY?: string;
  NVIDIA_BASE_URL?: string;
  NVIDIA_MODEL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  ADMIN_TOKEN?: string;
  ASSETS?: Fetcher;
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

const SECURITY_HEADERS: Record<string, string> = {
  // Strict CSP: same-origin scripts/styles only, no inline code, no framing.
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; " +
    "frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function errorJson(status: number, error: string, message?: string, extra?: Record<string, unknown>): Response {
  return json({ error, ...(message ? { message } : {}), ...extra }, status);
}

function withGuestCookie(response: Response, setCookie: string | null): Response {
  if (!setCookie) return response;
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", setCookie);
  return new Response(response.body, { status: response.status, headers });
}

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ?? "unknown";
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function handleHealth(env: Env): Response {
  const providers = buildProviders(env);
  return json({ ok: true, version: VERSION, providers: providerStatuses(providers) });
}

function handleConfig(env: Env): Response {
  const providers = buildProviders(env);
  return json({
    providers: providerStatuses(providers),
    limits: {
      maxInputChars: MAX_INPUT_CHARS,
      maxMessageChars: MAX_MESSAGE_CHARS,
      maxMessages: MAX_MESSAGES,
      maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    },
    saveHistory: false,
    version: VERSION,
  });
}

async function handleChat(request: Request, env: Env): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  const ip = clientIp(request);

  // Guests without an established cookie get a tighter burst allowance.
  const hadCookie = request.headers.get("Cookie")?.includes("vl_guest") ?? false;
  if (!hadCookie) {
    const burst = checkRateLimit(`guest-burst:${ip}`, GUEST_BURST_LIMIT);
    if (!burst.allowed) {
      return withGuestCookie(
        errorJson(429, "rate_limited", "Too many requests. Please wait a moment and try again."),
        setCookie,
      );
    }
  }
  const limit = checkRateLimit(`chat:${ip}:${guestId}`, CHAT_LIMIT);
  if (!limit.allowed) {
    const res = errorJson(429, "rate_limited", "Too many requests. Please wait a moment and try again.");
    res.headers.set("Retry-After", String(limit.retryAfterSeconds));
    return withGuestCookie(res, setCookie);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withGuestCookie(errorJson(400, "invalid_json", "Request body must be valid JSON."), setCookie);
  }

  let validated;
  try {
    validated = validateChatBody(body);
  } catch (err) {
    if (err instanceof ValidationError) {
      return withGuestCookie(errorJson(400, "invalid_request", err.message), setCookie);
    }
    throw err;
  }

  const ctx = { db: env.DB, providers: buildProviders(env), env, guestId };
  pruneBuckets();

  try {
    if (validated.stream) {
      return await handleChatStream(ctx, validated, setCookie);
    }
    const outcome = await runChat(ctx, validated);
    return withGuestCookie(
      json({
        reply: outcome.reply,
        provider: outcome.provider,
        model: outcome.model,
        toolsUsed: [],
        conversationId: outcome.conversationId,
        ...(outcome.demo ? { demo: true } : {}),
      }),
      setCookie,
    );
  } catch (err) {
    if (err instanceof ProviderError) {
      const status = err.status === 503 ? 503 : 502;
      return withGuestCookie(
        errorJson(
          status,
          err.status === 503 ? "provider_not_configured" : "provider_unavailable",
          err.message,
          { provider: err.provider },
        ),
        setCookie,
      );
    }
    throw err;
  }
}

async function handleChatStream(
  ctx: ChatContext,
  validated: ReturnType<typeof validateChatBody>,
  setCookie: string | null,
): Promise<Response> {
  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const send = (line: string) => writer.write(encoder.encode(line)).catch(() => undefined);

  const headers: Record<string, string> = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    ...SECURITY_HEADERS,
  };
  if (setCookie) headers["Set-Cookie"] = setCookie;

  const response = new Response(readable, { headers });

  try {
    const { outcome, done } = await runChatStream(ctx, validated, (delta) => {
      void send(`data: ${JSON.stringify({ delta })}\n\n`);
    });
    void done
      .then(({ conversationId }) => {
        void send(
          `data: ${JSON.stringify({
            done: true,
            provider: outcome.provider,
            model: outcome.model,
            toolsUsed: [],
            conversationId,
            ...(outcome.demo ? { demo: true } : {}),
          })}\n\n`,
        );
        void send("data: [DONE]\n\n");
        void writer.close();
      })
      .catch((err: unknown) => {
        const message = err instanceof ProviderError ? err.message : "Provider request failed.";
        const code = err instanceof ProviderError && err.status === 503 ? "provider_not_configured" : "provider_unavailable";
        void send(`data: ${JSON.stringify({ error: code, message })}\n\n`);
        void writer.close();
      });
  } catch (err) {
    // Provider resolution failed before streaming started.
    const message = err instanceof ProviderError ? err.message : "Provider request failed.";
    const code = err instanceof ProviderError && err.status === 503 ? "provider_not_configured" : "provider_unavailable";
    void send(`data: ${JSON.stringify({ error: code, message })}\n\n`);
    void writer.close();
  }
  return response;
}

async function handleListConversations(request: Request, env: Env): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  const limit = checkRateLimit(`conv:${clientIp(request)}:${guestId}`, CONVERSATION_LIMIT);
  if (!limit.allowed) {
    return withGuestCookie(errorJson(429, "rate_limited", "Too many requests."), setCookie);
  }
  // The guestId query param is accepted for convenience but NEVER trusted:
  // ownership is always the server-issued cookie guest id.
  const conversations = await listConversationsOwned(env.DB, guestId);
  return withGuestCookie(json({ conversations }), setCookie);
}

async function handleGetConversation(request: Request, env: Env, id: string): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  let conversationId: string;
  try {
    conversationId = validateConversationIdParam(id);
  } catch (err) {
    if (err instanceof ValidationError) return errorJson(400, "invalid_request", err.message);
    throw err;
  }
  const conversation = await getConversationOwned(env.DB, conversationId, guestId);
  if (!conversation) return withGuestCookie(errorJson(404, "not_found", "Conversation not found."), setCookie);
  return withGuestCookie(json({ conversation }), setCookie);
}

async function handleDeleteConversation(request: Request, env: Env, id: string): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  let conversationId: string;
  try {
    conversationId = validateConversationIdParam(id);
  } catch (err) {
    if (err instanceof ValidationError) return errorJson(400, "invalid_request", err.message);
    throw err;
  }
  const deleted = await deleteConversationOwned(env.DB, conversationId, guestId);
  if (!deleted) return withGuestCookie(errorJson(404, "not_found", "Conversation not found."), setCookie);
  return withGuestCookie(json({ ok: true, deleted: conversationId }), setCookie);
}

async function handleDeleteAllConversations(request: Request, env: Env): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  const deleted = await deleteAllConversationsOwned(env.DB, guestId);
  return withGuestCookie(json({ ok: true, deleted }), setCookie);
}

// ---------------------------------------------------------------------------
// Optional modules (owned by other agents).
// Literal dynamic imports: esbuild bundles each module as a lazy chunk and
// workerd can load it at runtime. If a module file is ever removed, the
// build fails at bundle time — that is the trade-off for real delegation in
// Workers (a fully dynamic specifier cannot resolve at runtime because
// workerd only loads modules that are in the bundle).
async function loadTelegramHandlerModule(): Promise<unknown> {
  try {
    return await import("./telegram/handler.js");
  } catch (err) {
    console.error("Optional module ./telegram/handler.js failed to load", err instanceof Error ? err.message : err);
    throw err;
  }
}

async function loadWorkspaceCoordinatorModule(): Promise<unknown> {
  try {
    return await import("./workspace/coordinator.js");
  } catch (err) {
    console.error("Optional module ./workspace/coordinator.js failed to load", err instanceof Error ? err.message : err);
    throw err;
  }
}

async function handleTelegramWebhook(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const limit = checkRateLimit(`webhook:${clientIp(request)}`, WEBHOOK_LIMIT);
  if (!limit.allowed) return errorJson(429, "rate_limited", "Too many requests.");

  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const presented = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (presented !== env.TELEGRAM_WEBHOOK_SECRET) {
      return errorJson(401, "unauthorized", "Invalid webhook secret token.");
    }
  }

  let handler: unknown;
  try {
    handler = await loadTelegramHandlerModule();
  } catch {
    return errorJson(503, "telegram_not_configured", "Telegram handler is not installed yet.");
  }
  // The telegram agent's entry point is handleTelegramWebhook(request, env, ctx).
  const mod = handler as {
    handleTelegramWebhook?: (req: Request, env: Env, ctx: ExecutionContext) => Promise<Response>;
  };
  if (typeof mod.handleTelegramWebhook !== "function") {
    return errorJson(503, "telegram_not_configured", "Telegram handler is not installed yet.");
  }
  return await mod.handleTelegramWebhook(request, env, ctx);
}

const WORKSPACE_KINDS = ["research", "drafting", "planning", "support", "meeting-notes", "analysis"] as const;

async function handleWorkspaceRun(request: Request, env: Env): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  const limit = checkRateLimit(`workspace:${clientIp(request)}:${guestId}`, WEBHOOK_LIMIT);
  if (!limit.allowed) {
    return withGuestCookie(errorJson(429, "rate_limited", "Too many requests."), setCookie);
  }

  let coordinator: unknown;
  try {
    coordinator = await loadWorkspaceCoordinatorModule();
  } catch {
    return withGuestCookie(
      errorJson(503, "workspace_not_configured", "Workspace coordinator is not installed yet."),
      setCookie,
    );
  }
  // The workspace agent's entry point is runWorkspaceTask(input, env, opts)
  // with an injected chat function; it is NOT a (request, env) handler.
  const mod = coordinator as {
    runWorkspaceTask?: (
      input: { task: string; kind: string; ownerId: string; provider?: string; model?: string },
      env: Record<string, unknown>,
      opts?: {
        signal?: AbortSignal;
        chat?: (input: {
          messages: Array<{ role: "system" | "user"; content: string }>;
          provider?: string;
          model?: string;
          signal?: AbortSignal;
        }) => Promise<string>;
      },
    ) => Promise<{
      runId: string;
      status: string;
      agents: unknown[];
      combinedAnswer: string;
      toolsUsed: string[];
      promptProposals: unknown[];
    }>;
  };
  if (typeof mod.runWorkspaceTask !== "function") {
    return withGuestCookie(
      errorJson(503, "workspace_not_configured", "Workspace coordinator is not installed yet."),
      setCookie,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withGuestCookie(errorJson(400, "invalid_json", "Request body must be valid JSON."), setCookie);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return withGuestCookie(errorJson(400, "invalid_request", "Request body must be a JSON object."), setCookie);
  }
  const { task, kind, provider, model } = body as Record<string, unknown>;
  if (typeof task !== "string" || task.trim().length === 0) {
    return withGuestCookie(errorJson(400, "invalid_request", "task is required."), setCookie);
  }
  if (task.length > 8000) {
    return withGuestCookie(errorJson(400, "invalid_request", "task exceeds 8000 characters."), setCookie);
  }
  const taskKind = typeof kind === "string" && (WORKSPACE_KINDS as readonly string[]).includes(kind) ? kind : "analysis";
  const providerId =
    provider === "openai-compatible" || provider === "nvidia" ? (provider as ProviderId) : undefined;
  if (provider !== undefined && !providerId) {
    return withGuestCookie(errorJson(400, "invalid_request", "provider must be 'openai-compatible' or 'nvidia'."), setCookie);
  }
  if (model !== undefined && (typeof model !== "string" || model.length === 0 || model.length > 256)) {
    return withGuestCookie(errorJson(400, "invalid_request", "model must be a non-empty string."), setCookie);
  }

  // Inject the shared provider layer as the coordinator's chat function.
  // No provider configured -> omit chat so the coordinator uses its
  // clearly-labelled demo/offline path (it never calls a provider itself).
  const providers = buildProviders(env);
  const defaultId = providerId ?? (providers["openai-compatible"].configured ? "openai-compatible" : providers.nvidia.configured ? "nvidia" : undefined);
  const chat =
    defaultId !== undefined
      ? async (input: {
          messages: Array<{ role: "system" | "user"; content: string }>;
          provider?: string;
          model?: string;
          signal?: AbortSignal;
        }): Promise<string> => {
          const id = (input.provider === "openai-compatible" || input.provider === "nvidia" ? input.provider : defaultId) as ProviderId;
          const adapter = providers[id];
          // The coordinator's system prompts are server-side only; the
          // provider adapters accept user/assistant, so system content is
          // folded into the following user message and labelled as such.
          const mapped: Array<{ role: "user" | "assistant"; content: string }> = input.messages.map((m) => ({
            role: "user" as const,
            content: m.role === "system" ? `Instructions: ${m.content}` : m.content,
          }));
          const result = await adapter.complete({
            messages: mapped,
            maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
            signal: input.signal,
          });
          return result.text;
        }
      : undefined;

  try {
    const result = await mod.runWorkspaceTask(
      { task: task.trim(), kind: taskKind, ownerId: guestId, provider: providerId, model: typeof model === "string" ? model : undefined },
      env as unknown as Record<string, unknown>,
      { chat },
    );
    return withGuestCookie(json({ ok: true, ...result }), setCookie);
  } catch (err) {
    if (err instanceof ProviderError) {
      return withGuestCookie(
        errorJson(502, "provider_unavailable", "AI provider request failed.", { provider: err.provider }),
        setCookie,
      );
    }
    console.error("Workspace run failed", err instanceof Error ? err.name : "unknown");
    return withGuestCookie(errorJson(500, "internal_error", "Workspace run failed."), setCookie);
  }
}

// Founder Command (smallest working slice, local only).
// Parses a Founder command and proposes a task — status is always
// 'proposed' and nothing is executed, sent, published, bought, deployed,
// or approved here. No provider call, no D1 write, no secrets.
// Body: { command: string }. Ambiguous input returns 200 with a single
// clarifying question instead of a task.
async function handleFounderCommand(request: Request): Promise<Response> {
  const { guestId, setCookie } = ensureGuestId(request);
  const limit = checkRateLimit(`founder:${clientIp(request)}:${guestId}`, CHAT_LIMIT);
  if (!limit.allowed) {
    return withGuestCookie(errorJson(429, "rate_limited", "Too many requests."), setCookie);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withGuestCookie(errorJson(400, "invalid_json", "Request body must be valid JSON."), setCookie);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return withGuestCookie(errorJson(400, "invalid_request", "Request body must be a JSON object."), setCookie);
  }
  const { command } = body as Record<string, unknown>;
  if (typeof command !== "string" || command.trim().length === 0) {
    return withGuestCookie(errorJson(400, "invalid_request", "command is required."), setCookie);
  }
  if (command.length > MAX_COMMAND_CHARS) {
    return withGuestCookie(
      errorJson(400, "invalid_request", `command exceeds ${MAX_COMMAND_CHARS} characters.`),
      setCookie,
    );
  }
  const outcome = founderCommand.handleCommand(command);
  if (outcome.kind === "clarification") {
    return withGuestCookie(
      json({ ok: true, clarification: outcome.question, category: null, owner: null }),
      setCookie,
    );
  }
  return withGuestCookie(
    json({
      ok: true,
      task: outcome.task,
      parsed: {
        category: outcome.parsed.category,
        confidence: outcome.parsed.confidence,
        departments: outcome.parsed.departments,
        owner: outcome.parsed.owner,
      },
    }),
    setCookie,
  );
}

async function handleWorkspaceProposals(request: Request, env: Env): Promise<Response> {  const { guestId, setCookie } = ensureGuestId(request);
  const limit = checkRateLimit(`workspace:${clientIp(request)}:${guestId}`, WEBHOOK_LIMIT);
  if (!limit.allowed) {
    return withGuestCookie(errorJson(429, "rate_limited", "Too many requests."), setCookie);
  }

  let coordinator: unknown;
  try {
    coordinator = await loadWorkspaceCoordinatorModule();
  } catch {
    return withGuestCookie(
      errorJson(503, "workspace_not_configured", "Workspace coordinator is not installed yet."),
      setCookie,
    );
  }
  const mod = coordinator as {
    listPromptProposals?: (env: Record<string, unknown>) => Promise<unknown[]>;
  };
  if (typeof mod.listPromptProposals !== "function") {
    return withGuestCookie(
      errorJson(503, "workspace_not_configured", "Workspace coordinator is not installed yet."),
      setCookie,
    );
  }
  // NOTE: proposals are not owner-scoped — the prompt_proposals table has
  // no owner_id column, so this lists all pending drafts for human review.
  // The workspace page is an optional team surface; see README.
  const proposals = await mod.listPromptProposals(env as unknown as Record<string, unknown>);
  return withGuestCookie(json({ proposals }), setCookie);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "GET" && path === "/api/health") return handleHealth(env);
      if (request.method === "GET" && path === "/api/config") return handleConfig(env);
      if (request.method === "POST" && path === "/api/chat") return await handleChat(request, env);
      if (request.method === "POST" && path === "/api/founder-command") {
        return await handleFounderCommand(request);
      }

      if (path === "/api/conversations") {
        if (request.method === "GET") return await handleListConversations(request, env);
        if (request.method === "DELETE") return await handleDeleteAllConversations(request, env);
      }
      if (path.startsWith("/api/conversations/")) {
        const id = decodeURIComponent(path.slice("/api/conversations/".length));
        if (request.method === "GET") return await handleGetConversation(request, env, id);
        if (request.method === "DELETE") return await handleDeleteConversation(request, env, id);
      }

      if (request.method === "POST" && path === "/api/telegram/webhook") {
        return await handleTelegramWebhook(request, env, _ctx);
      }
      if (request.method === "POST" && path === "/api/workspace/run") {
        return await handleWorkspaceRun(request, env);
      }
      if (request.method === "GET" && path === "/api/workspace/proposals") {
        return await handleWorkspaceProposals(request, env);
      }

      // API paths that matched nothing: JSON 404, never a stack trace.
      if (path.startsWith("/api/")) {
        return errorJson(404, "not_found", "Unknown API route.");
      }

      // Everything else is a static asset (frontend) served by the assets
      // binding; fall through to it when present.
      if (env.ASSETS) return await env.ASSETS.fetch(request);
      return errorJson(404, "not_found", "Not found.");
    } catch (err) {
      // Last-resort guard: never leak a stack trace or internal detail.
      console.error("Unhandled worker error", err instanceof Error ? err.name : "unknown");
      return errorJson(500, "internal_error", "An unexpected error occurred.");
    }
  },
};
