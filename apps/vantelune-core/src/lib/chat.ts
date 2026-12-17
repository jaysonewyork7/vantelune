// Chat orchestration: resolve the provider, call it, optionally persist
// history. No silent provider fallback — if the requested (or default)
// provider is not configured, the caller gets a 503 (or a demo reply when
// DEMO_MODE is on and no provider is configured at all).

import { appendMessages, createConversation, getConversationOwned } from "./db.js";
import { defaultProviderId, type ProviderEnv } from "./providers/index.js";
import type { Provider, ProviderId } from "./providers/types.js";
import { ProviderError } from "./providers/types.js";
import type { ValidatedChatBody } from "./validate.js";

export const DEMO_REPLY_PREFIX = "[Demo reply — no AI provider is configured]";

export interface ChatContext {
  db: D1Database;
  providers: Record<ProviderId, Provider>;
  env: ProviderEnv & { DEMO_MODE?: string };
  guestId: string;
}

export interface ChatOutcome {
  reply: string;
  provider: ProviderId | "demo";
  model: string;
  conversationId: string | null;
  demo: boolean;
}

function isDemoMode(ctx: ChatContext): boolean {
  return ctx.env.DEMO_MODE === "true";
}

function demoReply(body: ValidatedChatBody): string {
  const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
  const snippet = lastUser ? lastUser.content.slice(0, 200) : "";
  return (
    `${DEMO_REPLY_PREFIX} This is a local demo response — no AI provider ` +
    `was called and no message left this server. ` +
    (snippet ? `You said: "${snippet}". ` : "") +
    `Configure an AI provider (OPENAI_COMPATIBLE_API_KEY or NVIDIA_API_KEY) ` +
    `to get real replies.`
  );
}

/**
 * Resolve which provider to use. An explicit client choice is honoured;
 * otherwise the first configured provider wins. Returns null when no
 * provider is configured.
 */
export function resolveProvider(
  ctx: ChatContext,
  requested?: ProviderId,
): { provider: Provider; id: ProviderId } | null {
  if (requested) {
    const p = ctx.providers[requested];
    return p.configured ? { provider: p, id: requested } : null;
  }
  const id = defaultProviderId(ctx.providers);
  if (!id) return null;
  return { provider: ctx.providers[id], id };
}

export interface ResolvedChat {
  provider: Provider;
  id: ProviderId;
  /** A model override from the client is only accepted when the provider
   *  is configured; the server never invents a model name. */
  model: string;
}

/**
 * Non-streaming chat: validate provider availability, call the provider,
 * and persist history when saveHistory=true.
 * Throws ProviderError (503) when no provider is configured and demo mode
 * is off; returns a demo outcome when demo mode is on.
 */
export async function runChat(ctx: ChatContext, body: ValidatedChatBody): Promise<ChatOutcome> {
  const resolved = resolveProvider(ctx, body.provider);

  if (!resolved) {
    if (isDemoMode(ctx)) {
      const reply = demoReply(body);
      const conversationId = await persistIfRequested(ctx, body, reply, "demo", "demo");
      return { reply, provider: "demo", model: "demo", conversationId, demo: true };
    }
    throw new ProviderError(
      body.provider ?? "openai-compatible",
      503,
      "No AI provider is configured. Set OPENAI_COMPATIBLE_API_KEY or NVIDIA_API_KEY, or enable DEMO_MODE.",
    );
  }

  const model = body.model ?? resolved.provider.model ?? "";
  const result = await resolved.provider.complete({
    messages: body.messages,
    maxOutputTokens: body.maxOutputTokens,
  });
  const conversationId = await persistIfRequested(ctx, body, result.text, resolved.id, result.model ?? model);
  return {
    reply: result.text,
    provider: resolved.id,
    model: result.model ?? model,
    conversationId,
    demo: false,
  };
}

/**
 * Streaming chat: same resolution rules as runChat, but the provider calls
 * onToken for each delta. The caller owns the SSE response writer.
 * Returns the outcome metadata plus a promise that resolves to the full
 * reply text once the stream completes (used for history persistence).
 */
export async function runChatStream(
  ctx: ChatContext,
  body: ValidatedChatBody,
  onToken: (delta: string) => void,
): Promise<{ outcome: ChatOutcome; done: Promise<{ text: string; conversationId: string | null }> }> {
  const resolved = resolveProvider(ctx, body.provider);

  if (!resolved) {
    if (isDemoMode(ctx)) {
      const reply = demoReply(body);
      onToken(reply);
      const conversationId = await persistIfRequested(ctx, body, reply, "demo", "demo");
      return {
        outcome: { reply, provider: "demo", model: "demo", conversationId, demo: true },
        done: Promise.resolve({ text: reply, conversationId }),
      };
    }
    throw new ProviderError(
      body.provider ?? "openai-compatible",
      503,
      "No AI provider is configured. Set OPENAI_COMPATIBLE_API_KEY or NVIDIA_API_KEY, or enable DEMO_MODE.",
    );
  }

  const model = body.model ?? resolved.provider.model ?? "";
  const done = (async () => {
    let fullText = "";
    const result = await resolved.provider.complete({
      messages: body.messages,
      maxOutputTokens: body.maxOutputTokens,
      onToken: (delta) => {
        fullText += delta;
        onToken(delta);
      },
    });
    fullText = result.text;
    const conversationId = await persistIfRequested(ctx, body, fullText, resolved.id, result.model ?? model);
    return { text: fullText, conversationId };
  })();
  // Metadata is known up-front; the full text + conversation id arrive
  // via `done` once the provider stream finishes.
  const outcome: ChatOutcome = {
    reply: "",
    provider: resolved.id,
    model,
    conversationId: null,
    demo: false,
  };
  return { outcome, done };
}

/**
 * Persist the exchange only when the user opted in (saveHistory=true).
 * When no conversationId was supplied, a new conversation is created and
 * its id returned. When one was supplied, it must belong to this guest —
 * otherwise history is silently not saved (the reply itself is unaffected).
 */
async function persistIfRequested(
  ctx: ChatContext,
  body: ValidatedChatBody,
  reply: string,
  provider: string,
  model: string,
): Promise<string | null> {
  if (!body.saveHistory) return body.conversationId ?? null;
  const allMessages = [...body.messages, { role: "assistant" as const, content: reply }];
  if (body.conversationId) {
    const existing = await getConversationOwned(ctx.db, body.conversationId, ctx.guestId);
    if (!existing) return body.conversationId; // Not ours: don't save, don't fail the chat.
    await appendMessages(ctx.db, body.conversationId, allMessages);
    return body.conversationId;
  }
  const created = await createConversation(ctx.db, {
    ownerId: ctx.guestId,
    channel: "web",
    provider,
    model,
    messages: body.messages,
  });
  // Save the whole exchange: createConversation only inserts the
  // conversation row (title derived from the messages), so the user's
  // messages must be appended here along with the assistant reply.
  await appendMessages(ctx.db, created.id, allMessages);
  return created.id;
}
