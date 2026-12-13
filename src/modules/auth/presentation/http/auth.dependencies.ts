import { auth } from '@/libs/auth.js';
import { prisma } from '@/libs/prisma.js';
import { BetterAuthProvider } from '../../infrastructure/persistence/security/BetterAuthProvider.js';
import { PrismaUserRepository } from '../../infrastructure/persistence/PrismaUserRepository.js';
import { authUserCache } from '../../infrastructure/cache/AuthUserCache.js';
import { CachedAuthProvider } from '../../infrastructure/cache/CachedAuthProvider.js';
import { CachedUserRepository } from '../../infrastructure/cache/CachedUserRepository.js';
import type { SessionCookieConfig } from '../../infrastructure/cache/signedSessionCookie.js';
import { createGetSessionCache } from './getSessionCache.middleware.js';

let sessionCookieConfig: Promise<SessionCookieConfig> | null = null;
/** Cookie name and signing secret exactly as better-auth resolved them. */
export function betterAuthSessionCookie(): Promise<SessionCookieConfig> {
  sessionCookieConfig ??= auth.$context.then((context) => ({
    name: context.authCookies.sessionToken.name,
    secret: context.secret,
  }));
  return sessionCookieConfig;
}

export const userRepository = new CachedUserRepository(
  new PrismaUserRepository(prisma),
  authUserCache,
);

/** Session lookups (every `requireAuth`) are served from Redis when possible. */
export const authProvider = new CachedAuthProvider(
  new BetterAuthProvider(auth),
  userRepository,
  authUserCache,
  betterAuthSessionCookie,
);

/** Redis cache for better-auth's GET /api/auth/get-session. */
export const getSessionCache = createGetSessionCache({
  cache: authUserCache,
  cookieConfig: betterAuthSessionCookie,
  loadSession: async (headers) => {
    const { headers: responseHeaders, response } = await auth.api.getSession({
      headers,
      returnHeaders: true,
    });
    return { result: response, setCookie: responseHeaders.getSetCookie() };
  },
});
