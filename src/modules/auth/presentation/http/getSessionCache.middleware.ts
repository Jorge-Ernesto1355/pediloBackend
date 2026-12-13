import type { RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { AuthUserCache } from '../../infrastructure/cache/AuthUserCache.js';
import {
  readSignedSessionToken,
  type SessionCookieConfig,
} from '../../infrastructure/cache/signedSessionCookie.js';

export interface LoadedSession {
  /** better-auth's get-session result: `{ session, user }` or null. */
  result: { session: { userId: string; expiresAt: Date | string } } | null;
  /** Set-Cookie headers better-auth produced (session refresh or cookie cleanup). */
  setCookie: string[];
}

export interface GetSessionCacheDependencies {
  cache: AuthUserCache;
  cookieConfig: () => Promise<SessionCookieConfig>;
  loadSession: (headers: Headers) => Promise<LoadedSession>;
}

/**
 * Serves better-auth's GET /api/auth/get-session from Redis. The frontend calls it on every
 * navigation, so it is the hottest authenticated request.
 *
 * Anything unusual goes to better-auth untouched: query parameters (disableRefresh,
 * disableCookieCache...), a missing or forged cookie, a revoked session (better-auth must clear
 * the cookie) or Redis being unavailable.
 */
export function createGetSessionCache(dependencies: GetSessionCacheDependencies): RequestHandler {
  return async (request, response, next) => {
    if (request.method !== 'GET' || request.originalUrl.includes('?')) return next();
    if (!dependencies.cache.isAvailable()) return next();

    let token: string | null;
    try {
      token = readSignedSessionToken(
        request.headers.cookie ?? null,
        await dependencies.cookieConfig(),
      );
    } catch {
      return next();
    }
    if (!token) return next();

    const lookup = await dependencies.cache.lookupSessionResponse(token);
    if (lookup.status === 'unavailable' || lookup.status === 'revoked') return next();

    response.setHeader('Cache-Control', 'private, no-store');
    if (lookup.status === 'hit') {
      response.setHeader('X-Pedilo-Cache', 'HIT');
      return response.status(200).type('application/json').send(lookup.body);
    }

    let loaded: LoadedSession;
    try {
      loaded = await dependencies.loadSession(fromNodeHeaders(request.headers));
    } catch {
      return next();
    }
    for (const cookie of loaded.setCookie) response.append('Set-Cookie', cookie);
    const body = JSON.stringify(loaded.result);
    if (loaded.result) {
      await dependencies.cache.storeSessionResponse(
        token,
        loaded.result.session.userId,
        new Date(loaded.result.session.expiresAt),
        body,
        lookup.revocationVersion,
      );
    }
    response.setHeader('X-Pedilo-Cache', 'MISS');
    return response.status(200).type('application/json').send(body);
  };
}
