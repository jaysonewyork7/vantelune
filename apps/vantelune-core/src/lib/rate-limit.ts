// In-memory token-bucket rate limiting.
//
// LIMITATION (documented, by design): buckets live in the memory of a
// single Worker isolate. Cloudflare runs many isolates, so a determined
// client can exceed these limits across isolates. These limits are a
// cheap abuse guard, not a hard quota. A D1-backed (or Durable Object)
// limiter is the planned improvement for strict per-user quotas.

export interface BucketConfig {
  /** Maximum burst size. */
  capacity: number;
  /** Tokens refilled per minute (steady-state rate). */
  refillPerMinute: number;
}

interface Bucket {
  tokens: number;
  updatedAtMs: number;
}

const buckets = new Map<string, Bucket>();

/** Chat: 20 requests/min per (IP + guest) key, bursting to 20. */
export const CHAT_LIMIT: BucketConfig = { capacity: 20, refillPerMinute: 20 };
/** New guests (no cookie yet): at most 5 chat requests/min per IP. */
export const GUEST_BURST_LIMIT: BucketConfig = { capacity: 5, refillPerMinute: 5 };
/** Conversation list/read/delete: generous, abuse-only guard. */
export const CONVERSATION_LIMIT: BucketConfig = { capacity: 60, refillPerMinute: 60 };
/** Webhook / workspace endpoints. */
export const WEBHOOK_LIMIT: BucketConfig = { capacity: 120, refillPerMinute: 120 };

function take(key: string, config: BucketConfig, nowMs: number): boolean {
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { tokens: config.capacity, updatedAtMs: nowMs };
    buckets.set(key, bucket);
  }
  const elapsedMin = (nowMs - bucket.updatedAtMs) / 60_000;
  if (elapsedMin > 0) {
    bucket.tokens = Math.min(config.capacity, bucket.tokens + elapsedMin * config.refillPerMinute);
    bucket.updatedAtMs = nowMs;
  }
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until at least one token is available (0 when allowed). */
  retryAfterSeconds: number;
}

export function checkRateLimit(key: string, config: BucketConfig, nowMs = Date.now()): RateLimitResult {
  const allowed = take(key, config, nowMs);
  if (allowed) return { allowed: true, retryAfterSeconds: 0 };
  const bucket = buckets.get(key);
  const deficit = bucket ? 1 - bucket.tokens : 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((deficit / config.refillPerMinute) * 60));
  return { allowed: false, retryAfterSeconds };
}

/** Prune stale buckets so the map stays bounded (call opportunistically). */
export function pruneBuckets(nowMs = Date.now()): void {
  for (const [key, bucket] of buckets) {
    if (nowMs - bucket.updatedAtMs > 10 * 60_000) buckets.delete(key);
  }
}
