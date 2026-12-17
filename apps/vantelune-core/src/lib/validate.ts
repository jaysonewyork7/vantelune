// Input validation for the public API.
// Every client-supplied value is checked here before it reaches a provider
// or the database. Errors are safe to return to the client as-is.

import type { ChatMessage, ProviderId } from "./providers/types.js";

export const MAX_MESSAGES = 50;
export const MAX_MESSAGE_CHARS = 8_000;
/** Alias: max characters of user input per message (same as per-message cap). */
export const MAX_INPUT_CHARS = MAX_MESSAGE_CHARS;
export const MAX_OUTPUT_TOKENS = 4_000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 4_000;
export const MAX_CONVERSATION_ID_LENGTH = 128;

/** Error carrying an HTTP status for a client validation failure. */
export class ValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProviderId(value: unknown): value is ProviderId {
  return value === "openai-compatible" || value === "nvidia";
}

export interface ValidatedChatBody {
  conversationId?: string;
  messages: ChatMessage[];
  provider?: ProviderId;
  model?: string;
  saveHistory: boolean;
  stream: boolean;
  maxOutputTokens: number;
}

/**
 * Validate POST /api/chat JSON. Rejects:
 * - system/developer roles from the client (only user/assistant allowed)
 * - more than 50 messages, or a message longer than 8000 chars
 * - unknown providers, non-string content, bad types throughout
 */
export function validateChatBody(body: unknown): ValidatedChatBody {
  if (!isRecord(body)) throw new ValidationError("Request body must be a JSON object");

  if (body.messages === undefined) throw new ValidationError("messages is required");
  if (!Array.isArray(body.messages)) throw new ValidationError("messages must be an array");
  if (body.messages.length === 0) throw new ValidationError("messages must not be empty");
  if (body.messages.length > MAX_MESSAGES) {
    throw new ValidationError(`messages must contain at most ${MAX_MESSAGES} entries`);
  }

  const messages: ChatMessage[] = body.messages.map((entry, i) => {
    if (!isRecord(entry)) throw new ValidationError(`messages[${i}] must be an object`);
    if (entry.role !== "user" && entry.role !== "assistant") {
      throw new ValidationError(`messages[${i}].role must be 'user' or 'assistant'`);
    }
    if (typeof entry.content !== "string") {
      throw new ValidationError(`messages[${i}].content must be a string`);
    }
    if (entry.content.length === 0) throw new ValidationError(`messages[${i}].content must not be empty`);
    if (entry.content.length > MAX_MESSAGE_CHARS) {
      throw new ValidationError(`messages[${i}].content exceeds ${MAX_MESSAGE_CHARS} characters`);
    }
    return { role: entry.role, content: entry.content };
  });

  let conversationId: string | undefined;
  if (body.conversationId !== undefined) {
    if (typeof body.conversationId !== "string" || body.conversationId.length === 0) {
      throw new ValidationError("conversationId must be a non-empty string");
    }
    if (body.conversationId.length > MAX_CONVERSATION_ID_LENGTH) {
      throw new ValidationError("conversationId is too long");
    }
    if (!/^[A-Za-z0-9_-]+$/.test(body.conversationId)) {
      throw new ValidationError("conversationId contains invalid characters");
    }
    conversationId = body.conversationId;
  }

  let provider: ProviderId | undefined;
  if (body.provider !== undefined) {
    if (!isProviderId(body.provider)) {
      throw new ValidationError("provider must be 'openai-compatible' or 'nvidia'");
    }
    provider = body.provider;
  }

  let model: string | undefined;
  if (body.model !== undefined) {
    if (typeof body.model !== "string" || body.model.length === 0) {
      throw new ValidationError("model must be a non-empty string");
    }
    if (body.model.length > 256) throw new ValidationError("model is too long");
    model = body.model;
  }

  let saveHistory = false;
  if (body.saveHistory !== undefined) {
    if (typeof body.saveHistory !== "boolean") throw new ValidationError("saveHistory must be a boolean");
    saveHistory = body.saveHistory;
  }

  let stream = false;
  if (body.stream !== undefined) {
    if (typeof body.stream !== "boolean") throw new ValidationError("stream must be a boolean");
    stream = body.stream;
  }

  let maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS;
  if (body.maxOutputTokens !== undefined) {
    if (typeof body.maxOutputTokens !== "number" || !Number.isInteger(body.maxOutputTokens)) {
      throw new ValidationError("maxOutputTokens must be an integer");
    }
    if (body.maxOutputTokens < 1 || body.maxOutputTokens > MAX_OUTPUT_TOKENS) {
      throw new ValidationError(`maxOutputTokens must be between 1 and ${MAX_OUTPUT_TOKENS}`);
    }
    maxOutputTokens = body.maxOutputTokens;
  }

  return { conversationId, messages, provider, model, saveHistory, stream, maxOutputTokens };
}

export function validateGuestIdParam(value: string | null): string | null {
  if (value === null) return null;
  if (value.length > MAX_CONVERSATION_ID_LENGTH) throw new ValidationError("guestId is too long");
  return value;
}

export function validateConversationIdParam(value: string): string {
  if (!value || value.length > MAX_CONVERSATION_ID_LENGTH) {
    throw new ValidationError("Invalid conversation id");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new ValidationError("Invalid conversation id");
  return value;
}
