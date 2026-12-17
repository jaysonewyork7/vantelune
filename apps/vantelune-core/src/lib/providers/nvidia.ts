// NVIDIA provider adapter.
// Talks to NVIDIA's OpenAI-compatible chat-completions endpoint
// (default base https://integrate.api.nvidia.com/v1; model, key and base
// URL all come from env — never invented here).
// The request/response shape is the OpenAI-compatible one, so this adapter
// reuses OpenAICompatibleProvider and only supplies NVIDIA defaults.

import { OpenAICompatibleProvider } from "./openai-compatible.js";
import type { Provider, ProviderConfig } from "./types.js";

export const NVIDIA_DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1";

/**
 * Build the NVIDIA provider. When no base URL is configured, the public
 * NVIDIA NIM endpoint above is used as the default base URL — the model
 * and API key still must come from env.
 */
export function createNvidiaProvider(config: Omit<ProviderConfig, "baseUrl"> & { baseUrl?: string }): Provider {
  const inner = new OpenAICompatibleProvider({
    baseUrl: config.baseUrl?.trim() ? config.baseUrl : NVIDIA_DEFAULT_BASE_URL,
    apiKey: config.apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
  });
  // Present as the nvidia provider while reusing the shared implementation.
  return {
    id: "nvidia",
    configured: inner.configured,
    model: inner.model,
    complete: (options) => inner.complete(options),
  };
}
