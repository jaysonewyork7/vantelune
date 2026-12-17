// Telegram Bot API client for Vantelune Core.
//
// Sends plain-text messages (no parse_mode, so model/user text containing
// `*`, `_`, `[` etc. can never break formatting). No token is ever logged
// or included in an error message.
//
// The bot token is passed in by the caller on every call — this module
// never reads Worker env itself, so it stays usable from tests and from
// any future caller.

/** Telegram's per-message text limit (characters). */
export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

/** Per-request timeout for a single sendMessage call. */
export const TELEGRAM_SEND_TIMEOUT_MS = 10_000;

/**
 * Split text into chunks of at most `maxLength` characters, preferring
 * paragraph / line / word boundaries so replies are not cut mid-sentence.
 * A chunk is never split inside a UTF-16 surrogate pair (emoji stay
 * intact), and over-long words (e.g. a long URL) are hard-split at the
 * limit rather than dropped. Returns at least one chunk for non-empty
 * input; empty/whitespace-only input returns [].
 */
export function splitTelegramMessage(text: string, maxLength: number = TELEGRAM_MAX_MESSAGE_LENGTH): string[] {
  if (maxLength < 1) throw new Error("maxLength must be at least 1");
  if (!text) return [];
  if (text.length <= maxLength) return [text];

  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxLength, text.length);
    if (end < text.length) {
      // Prefer a natural boundary in the tail of this chunk. Search
      // backwards from `end` for a paragraph break, line break, then a
      // space; only accept a cut that leaves a non-trivial chunk behind.
      const searchFrom = Math.max(start + 200, end - 500);
      let cut = -1;
      for (const sep of ["\n\n", "\n", " "]) {
        const idx = text.lastIndexOf(sep, end - sep.length);
        if (idx >= searchFrom && idx > start) {
          cut = idx + sep.length;
          break;
        }
      }
      if (cut > start) {
        end = cut;
      } else if (
        end > start + 1 &&
        end < text.length &&
        isHighSurrogate(text.charCodeAt(end - 1)) &&
        isLowSurrogate(text.charCodeAt(end))
      ) {
        // Hard cut would split a surrogate pair: move the pair whole.
        end -= 1;
      }
    }
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function redactToken(message: string, token: string): string {
  // Defensive: a fetch/network error must never carry the bot token
  // into a log or an upstream error. The token is never in our own
  // messages; this only guards against runtimes that embed the URL.
  return token ? message.split(token).join("[redacted]") : message;
}

/**
 * Send `text` to a Telegram chat, splitting it into <=4096-character
 * messages when needed. Parts are sent sequentially in order.
 *
 * Throws on network failure, timeout, or a non-2xx Telegram response
 * (e.g. blocked bot, unknown chat). The error message contains only the
 * HTTP status — never the token, chat contents, or Telegram's body.
 * Empty/whitespace-only text is a no-op (Telegram rejects empty messages).
 */
export async function sendTelegramMessage(token: string, chatId: number, text: string): Promise<void> {
  if (!token) throw new Error("Telegram bot token is required");
  if (!text || !text.trim()) return;

  for (const part of splitTelegramMessage(text)) {
    await sendOnePart(token, chatId, part);
  }
}

async function sendOnePart(token: string, chatId: number, text: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_SEND_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Telegram sendMessage failed with status ${response.status}`);
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Telegram sendMessage timed out");
    }
    if (err instanceof Error) {
      throw new Error(redactToken(err.message, token));
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
