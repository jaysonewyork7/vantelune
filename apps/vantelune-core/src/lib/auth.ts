// Guest identity — server-issued, cookie-based, no accounts required.
//
// The server issues a random guest id in a secure HttpOnly SameSite=Lax
// cookie (vl_guest). The client-supplied guestId query parameter is NEVER
// trusted for ownership: it is only used as a hint for listing, and every
// conversation operation re-checks owner_id against the cookie guest id.
// A guest id is just an opaque random token; it is not a login and grants
// access only to conversations that guest created.

export const GUEST_COOKIE_NAME = "vl_guest";
const GUEST_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 year
const GUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newGuestId(): string {
  return crypto.randomUUID();
}

export function isValidGuestId(value: string): boolean {
  return GUEST_ID_PATTERN.test(value);
}

/** Parse the guest id from a request's Cookie header, if present and valid. */
export function getGuestIdFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === GUEST_COOKIE_NAME) {
      const value = decodeURIComponent(rest.join("="));
      return isValidGuestId(value) ? value : null;
    }
  }
  return null;
}

/**
 * Ensure the request has a guest id: reuse the cookie one, or issue a new
 * random id. Returns the id plus a Set-Cookie value when a new id was
 * issued (null when the existing cookie was reused).
 */
export function ensureGuestId(request: Request): { guestId: string; setCookie: string | null } {
  const existing = getGuestIdFromRequest(request);
  if (existing) return { guestId: existing, setCookie: null };
  const guestId = newGuestId();
  const url = new URL(request.url);
  const secure = url.protocol === "https:" ? "; Secure" : "";
  const setCookie =
    `${GUEST_COOKIE_NAME}=${guestId}; Path=/; Max-Age=${GUEST_COOKIE_MAX_AGE_SECONDS}; ` +
    `HttpOnly; SameSite=Lax${secure}`;
  return { guestId, setCookie };
}
