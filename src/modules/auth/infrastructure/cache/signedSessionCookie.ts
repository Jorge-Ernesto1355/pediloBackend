import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionCookieConfig {
  /** Exact cookie name better-auth uses (includes the `__Secure-` prefix on HTTPS). */
  name: string;
  /** Secret better-auth signs the cookie with. */
  secret: string;
}

const MAX_TOKEN_LENGTH = 256;
const SIGNATURE_LENGTH = 44;

/**
 * Returns the raw session token only when the cookie carries a valid better-auth HMAC signature.
 * Mirrors better-call's `getSignedCookie`: first cookie with the name wins, values are
 * URI-decoded and the signature is a 44-char base64 HMAC-SHA256 of the token.
 */
export function readSignedSessionToken(
  cookieHeader: string | null,
  config: SessionCookieConfig,
): string | null {
  if (!cookieHeader) return null;
  const value = firstCookie(cookieHeader, config.name);
  if (!value) return null;

  const separator = value.lastIndexOf('.');
  if (separator < 1) return null;
  const token = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  if (token.length > MAX_TOKEN_LENGTH) return null;
  if (signature.length !== SIGNATURE_LENGTH || !signature.endsWith('=')) return null;

  const expected = createHmac('sha256', config.secret).update(token, 'utf8').digest();
  const provided = Buffer.from(signature, 'base64');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  return token;
}

function firstCookie(header: string, name: string): string | null {
  let index = 0;
  while (index < header.length) {
    const equals = header.indexOf('=', index);
    if (equals === -1) return null;
    let end = header.indexOf(';', index);
    if (end === -1) end = header.length;
    else if (end < equals) {
      index = header.lastIndexOf(';', equals - 1) + 1;
      continue;
    }
    if (header.slice(index, equals).trim() === name) {
      let raw = header.slice(equals + 1, end).trim();
      if (raw.codePointAt(0) === 34) raw = raw.slice(1, -1);
      return tryDecode(raw);
    }
    index = end + 1;
  }
  return null;
}

function tryDecode(value: string): string {
  try {
    return value.includes('%') ? decodeURIComponent(value) : value;
  } catch {
    return value;
  }
}
