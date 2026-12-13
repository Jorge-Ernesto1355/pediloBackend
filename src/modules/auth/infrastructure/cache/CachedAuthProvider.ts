import type { User } from '@/modules/auth/domain/entities/User.js';
import type {
  AuthProvider,
  AuthSessionResult,
  SignInInput,
  SignUpInput,
} from '@/modules/auth/domain/ports/AuthProvider.js';
import type { UserRepository } from '@/modules/auth/domain/ports/userRepository.js';
import type { AuthUserCache } from './AuthUserCache.js';
import { readSignedSessionToken, type SessionCookieConfig } from './signedSessionCookie.js';

export interface SessionDetailsProvider extends AuthProvider {
  getSessionDetails(headers: Headers): Promise<{ user: User; expiresAt: Date } | null>;
}

/**
 * Serves `getSession` (used by every `requireAuth`) from Redis:
 * 1. The session cookie's better-auth HMAC signature is verified locally, so a forged or
 *    tampered cookie never reaches Redis and is handed to better-auth as before.
 * 2. The verified token is looked up by its HMAC digest; a hit gives the user id, and the user
 *    comes from the (also cached) user repository.
 * 3. A miss asks better-auth/PostgreSQL and caches the result for at most SESSION_TTL_SECONDS.
 * Sign-up, sign-in, sign-out and password changes are always delegated untouched.
 */
export class CachedAuthProvider implements AuthProvider {
  constructor(
    private readonly inner: SessionDetailsProvider,
    private readonly users: UserRepository,
    private readonly cache: AuthUserCache,
    private readonly cookieConfig: () => Promise<SessionCookieConfig>,
  ) {}

  async getSession(headers: Headers): Promise<User | null> {
    if (!this.cache.isAvailable()) return this.inner.getSession(headers);
    const token = readSignedSessionToken(headers.get('cookie'), await this.cookieConfig());
    if (!token) return this.inner.getSession(headers);

    const lookup = await this.cache.lookupSession(token);
    // Session tokens are random and never reused: a revoked token stays revoked.
    if (lookup.status === 'revoked') return null;
    if (lookup.status === 'hit') {
      const user = await this.users.findById(lookup.userId);
      if (user) return user;
    }

    const details = await this.inner.getSessionDetails(headers);
    if (!details) return null;
    if (lookup.status === 'miss') {
      await this.cache.storeSession(
        token,
        details.user.getId(),
        details.expiresAt,
        lookup.revocationVersion,
      );
    }
    return details.user;
  }

  signUp(input: SignUpInput): Promise<AuthSessionResult> {
    return this.inner.signUp(input);
  }

  signIn(input: SignInInput): Promise<AuthSessionResult> {
    return this.inner.signIn(input);
  }

  async signOut(headers: Headers): Promise<void> {
    // better-auth's session delete hook revokes the cached token; this also covers a sign-out
    // whose hook could not reach Redis.
    const token = readSignedSessionToken(headers.get('cookie'), await this.cookieConfig());
    await this.inner.signOut(headers);
    if (token) await this.cache.revokeSession(token);
  }

  changePassword(
    headers: Headers,
    currentPassword: string,
    newPassword: string,
  ): Promise<string[]> {
    return this.inner.changePassword(headers, currentPassword, newPassword);
  }
}
