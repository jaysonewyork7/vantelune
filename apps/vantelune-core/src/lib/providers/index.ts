// Provider registry — builds adapters from Worker env and exposes the
// status view used by GET /api/health and GET /api/config.
// There is NO silent fallback between providers: the caller picks one
// explicitly (or the configured default), and a missing provider is a 503.

import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { createNvidiaProvider } from "./nvidia.js";
import type { Provider, ProviderId, ProviderStatus } from "./types.js";

/** The subset of Worker env this module needs. */
export interface ProviderEnv {
  OPENAI_COMPATIBLE_API_KEY?: string;
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_MODEL?: string;
  NVIDIA_API_KEY?: string;
  NVIDIA_BASE_URL?: string;
  NVIDIA_MODEL?: string;
}

export const DEFAULT_TIMEOUT_MS = 30_000;

export function buildProviders(env: ProviderEnv, timeoutMs = DEFAULT_TIMEOUT_MS): Record<ProviderId, Provider> {
  return {
    "openai-compatible": new OpenAICompatibleProvider({
      baseUrl: env.OPENAI_COMPATIBLE_BASE_URL ?? "",
      apiKey: env.OPENAI_COMPATIBLE_API_KEY ?? "",
      model: env.OPENAI_COMPATIBLE_MODEL ?? "",
      timeoutMs,
    }),
    nvidia: createNvidiaProvider({
      baseUrl: env.NVIDIA_BASE_URL,
      apiKey: env.NVIDIA_API_KEY ?? "",
      model: env.NVIDIA_MODEL ?? "",
      timeoutMs,
    }),
  };
}

/** Preferred default when the client does not name a provider. */
export function defaultProviderId(providers: Record<ProviderId, Provider>): ProviderId | null {
  if (providers["openai-compatible"].configured) return "openai-compatible";
  if (providers.nvidia.configured) return "nvidia";
  return null;
}

export function providerStatuses(providers: Record<ProviderId, Provider>): ProviderStatus[] {
  return (Object.keys(providers) as ProviderId[]).map((id) => {
    const p = providers[id];
    return {
      id,
      status: p.configured ? "configured" : "not_configured",
      ...(p.model ? { model: p.model } : {}),
    };
  });
}
