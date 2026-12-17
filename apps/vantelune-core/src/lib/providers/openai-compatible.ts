// OpenAI-compatible provider adapter.
// Talks to any OpenAI-compatible /chat/completions endpoint (base URL,
// API key and model all come from env — never invented here).
// Server-side only. Prompts, responses and keys are never logged.

import {
  type ChatCompletionOptions,
  type ChatCompletionResult,
  type Provider,
  type ProviderConfig,
  ProviderError,
  type ProviderId,
} from "./types.js";

const ID: ProviderId = "openai-compatible";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 1;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Minimal SSE parsing for streamed chat completions. */
async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onToken: (delta: string) => void,
  signal: AbortSignal,
): Promise<{ text: string; model?: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let model: string | undefined;

  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice("data:".length).trim();
        if (data === "[DONE]") continue;
        let chunk: {
          model?: string;
          choices?: Array<{ delta?: { content?: string } }>;
        };
        try {
          chunk = JSON.parse(data) as typeof chunk;
        } catch {
          continue; // Skip malformed SSE lines; never crash the stream.
        }
        if (chunk.model) model = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          fullText += delta;
          onToken(delta);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { text: fullText, model };
}

export class OpenAICompatibleProvider implements Provider {
  readonly id: ProviderId = ID;
  readonly configured: boolean;
  readonly model?: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(config: ProviderConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.model = config.model || undefined;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.configured = Boolean(this.baseUrl && this.apiKey && this.model);
  }

  async complete(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    if (!this.configured || !this.model) {
      throw new ProviderError(ID, 503, "OpenAI-compatible provider is not configured");
    }

    const url = `${this.baseUrl}/chat/completions`;
    const payload = {
      model: this.model,
      messages: options.messages.map((m) => ({ role: m.role, content: m.content })),
      max_tokens: options.maxOutputTokens,
      stream: Boolean(options.onToken),
    };

    let attempt = 0;
    for (;;) {
      attempt += 1;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
      // Honour a caller-provided signal as well.
      const onCallerAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onCallerAbort, { once: true });
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timeout);
        if (err instanceof DOMException && err.name === "AbortError") {
          throw new ProviderError(ID, 504, "Provider request timed out", true);
        }
        // Network failure: retry once, then report as unavailable.
        if (attempt <= MAX_RETRIES) {
          await sleep(500 * attempt);
          continue;
        }
        throw new ProviderError(ID, 502, "Provider request failed", true);
      } finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", onCallerAbort);
      }

      if (response.ok) {
        if (options.onToken) {
          if (!response.body) return { text: "", model: this.model };
          const streamed = await readSseStream(response.body, options.onToken, controller.signal);
          return { text: streamed.text, model: streamed.model ?? this.model };
        }
        const data = (await response.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string | null } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        const text = data.choices?.[0]?.message?.content ?? "";
        return {
          text,
          model: data.model ?? this.model,
          usage: data.usage
            ? {
                promptTokens: data.usage.prompt_tokens,
                completionTokens: data.usage.completion_tokens,
                totalTokens: data.usage.total_tokens,
              }
            : undefined,
        };
      }

      // Never retry 4xx other than 429; never leak provider error bodies.
      if (isRetryableStatus(response.status) && attempt <= MAX_RETRIES) {
        const retryAfter = Number(response.headers.get("Retry-After"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : 500 * attempt);
        continue;
      }
      if (response.status === 429) {
        throw new ProviderError(ID, 502, "Provider is rate limited; please try again shortly", true);
      }
      if (response.status >= 500) {
        throw new ProviderError(ID, 502, "Provider is temporarily unavailable", true);
      }
      throw new ProviderError(ID, 502, "Provider rejected the request");
    }
  }
}
