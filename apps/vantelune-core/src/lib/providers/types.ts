// Provider adapter types — shared by all AI provider adapters.
// Adapters are server-side only: keys never leave the Worker.

export type ProviderId = "openai-compatible" | "nvidia";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatCompletionOptions {
  /** Messages in chronological order (client-supplied, already validated). */
  messages: ChatMessage[];
  /** Max tokens the model may generate. */
  maxOutputTokens: number;
  /** AbortSignal for the request timeout (owned by the caller). */
  signal?: AbortSignal;
  /**
   * When provided, the adapter calls onToken for each streamed text delta
   * and resolves with the full accumulated text. When omitted, the adapter
   * performs a single non-streaming request.
   */
  onToken?: (delta: string) => void;
}

export interface ChatCompletionResult {
  /** Full assistant reply text. */
  text: string;
  /** Model actually used, as reported by the provider (if any). */
  model?: string;
  /** Token usage as reported by the provider (if any). */
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

/** Error thrown by a provider adapter. `status` maps to the HTTP status
 *  the API should return (502/503 for provider failures, never 500 with
 *  provider internals). `retryable` is informational only. */
export class ProviderError extends Error {
  readonly status: number;
  readonly provider: ProviderId;
  readonly retryable: boolean;

  constructor(provider: ProviderId, status: number, message: string, retryable = false) {
    super(message);
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
  }
}

/** Configuration for one provider, taken from Worker env (never logged). */
export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Request timeout in ms. Defaults to 30_000. */
  timeoutMs?: number;
}

export interface Provider {
  readonly id: ProviderId;
  /** True when baseUrl + apiKey + model are all present. */
  readonly configured: boolean;
  /** The model name from env, or undefined when not configured. */
  readonly model?: string;
  complete(options: ChatCompletionOptions): Promise<ChatCompletionResult>;
}

/** Status shape returned by GET /api/health and GET /api/config. */
export type ProviderStatusValue = "configured" | "not_configured" | "disabled";

export interface ProviderStatus {
  id: ProviderId;
  status: ProviderStatusValue;
  model?: string;
}
