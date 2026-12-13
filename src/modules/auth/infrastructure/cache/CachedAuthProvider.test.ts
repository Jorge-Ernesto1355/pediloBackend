import { describe, expect, it, vi } from 'vitest';
import { makeSignature } from 'better-auth/crypto';
import { User } from '@/modules/auth/domain/entities/User.js';
import { CacheCrypto } from '@/shared/cache/CacheCrypto.js';
import { AuthUserCache } from './AuthUserCache.js';
import { fakeAuthRedis as fakeRedis } from './fakeAuthRedis.testHelper.js';
import { CachedAuthProvider, type SessionDetailsProvider } from './CachedAuthProvider.js';
import { CachedUserRepository } from './CachedUserRepository.js';

/** Signs a session cookie value with better-auth's own HMAC, as better-call does. */
async function signCookieValue(token: string, secret: string): Promise<string> {
  return encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
}

const cookie = {
  name: 'better-auth-local.session_token',
  secret: 'cookie-secret-0123456789abcdef',
};

const user = (name = 'Ana', businessId: string | null = 'business-1') =>
  User.create({
    id: 'user-1',
    email: 'ana@pedilo.mx',
    name,
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    businessId,
  });

async function setup(options: { redisAvailable?: boolean } = {}) {
  const redis = fakeRedis();
  const cache = new AuthUserCache(new CacheCrypto('server-secret-0123456789abcdef', 'auth'), {
    get: () => (options.redisAvailable === false ? null : redis),
  });
  const inner = {
    getSession: vi.fn(),
    getSessionDetails: vi.fn(async (_headers: Headers) => ({
      user: user(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    })),
    signUp: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(async () => undefined),
    changePassword: vi.fn(),
  } satisfies SessionDetailsProvider;
  inner.getSession.mockImplementation(
    async (headers: Headers) => (await inner.getSessionDetails(headers))?.user ?? null,
  );
  const usersSource = { findById: vi.fn(async () => user()), findByEmail: vi.fn() };
  const users = new CachedUserRepository(usersSource, cache);
  const provider = new CachedAuthProvider(inner, users, cache, async () => cookie);
  const headers = new Headers({
    cookie: `${cookie.name}=${await signCookieValue('token-1', cookie.secret)}`,
  });
  return { redis, cache, inner, usersSource, users, provider, headers };
}

describe('CachedAuthProvider', () => {
  it('validates a session once and then serves it from Redis without better-auth', async () => {
    const { provider, inner, usersSource, headers } = await setup();

    await provider.getSession(headers);
    const second = await provider.getSession(headers);
    const third = await provider.getSession(headers);

    expect(inner.getSessionDetails).toHaveBeenCalledTimes(1);
    expect(usersSource.findById).toHaveBeenCalledTimes(1);
    expect(second?.toJSON()).toEqual(user().toJSON());
    expect(third?.getBusinessId()).toBe('business-1');
  });

  it('stores only digested keys and encrypted values', async () => {
    const { provider, redis, headers } = await setup();

    await provider.getSession(headers);
    await provider.getSession(headers);

    const dump = [...redis.values.entries()].flat().join('\n');
    expect(dump).not.toContain('token-1');
    expect(dump).not.toContain('user-1');
    expect(dump).not.toContain('ana@pedilo.mx');
  });

  it('rejects a revoked session immediately, even if its entry was still cached', async () => {
    const { provider, cache, inner, headers } = await setup();
    await provider.getSession(headers);

    await cache.revokeSession('token-1');

    expect(await provider.getSession(headers)).toBeNull();
    expect(inner.getSessionDetails).toHaveBeenCalledTimes(1);
  });

  it('does not cache a session read from PostgreSQL right before it was revoked', async () => {
    const { provider, cache, inner, headers } = await setup();
    inner.getSessionDetails.mockImplementationOnce(async () => {
      await cache.revokeSession('token-1'); // logout lands while this request reads the DB
      return { user: user(), expiresAt: new Date(Date.now() + 60_000) };
    });

    await provider.getSession(headers);
    inner.getSessionDetails.mockResolvedValueOnce(null as never);

    expect(await provider.getSession(headers)).toBeNull();
  });

  it('revokes the cached token on sign-out', async () => {
    const { provider, inner, headers } = await setup();
    await provider.getSession(headers);

    await provider.signOut(headers);

    expect(inner.signOut).toHaveBeenCalledOnce();
    expect(await provider.getSession(headers)).toBeNull();
  });

  it('reloads the user after invalidateUser (name or business changed)', async () => {
    const { provider, cache, usersSource, headers } = await setup();
    await provider.getSession(headers);
    await provider.getSession(headers);

    usersSource.findById.mockResolvedValue(user('Ana María', null));
    await cache.invalidateUser('user-1');
    const refreshed = await provider.getSession(headers);

    expect(refreshed?.getName()).toBe('Ana María');
    expect(refreshed?.getBusinessId()).toBeNull();
  });

  it('never caches past the session expiry', async () => {
    const { provider, inner, headers } = await setup();
    inner.getSessionDetails.mockResolvedValue({
      user: user(),
      expiresAt: new Date(Date.now() - 1),
    });

    await provider.getSession(headers);
    await provider.getSession(headers);

    expect(inner.getSessionDetails).toHaveBeenCalledTimes(2);
  });

  it('hands forged cookies to better-auth instead of trusting Redis', async () => {
    const { provider, inner, redis } = await setup();
    const forged = new Headers({
      cookie: `${cookie.name}=${await signCookieValue('token-1', 'attacker-secret-0123456789')}`,
    });
    inner.getSessionDetails.mockResolvedValue(null as never);

    expect(await provider.getSession(forged)).toBeNull();
    expect(redis.mGet).not.toHaveBeenCalled();
    expect(inner.getSession).toHaveBeenCalledOnce();
  });

  it('falls back to better-auth when Redis is unavailable', async () => {
    const { provider, inner, headers } = await setup({ redisAvailable: false });

    await provider.getSession(headers);
    await provider.getSession(headers);

    expect(inner.getSession).toHaveBeenCalledTimes(2);
  });

  it('ignores tampered cache entries', async () => {
    const { provider, inner, redis, headers } = await setup();
    await provider.getSession(headers);
    for (const [key, value] of redis.values) redis.values.set(key, `${value}x`);

    await provider.getSession(headers);

    expect(inner.getSessionDetails).toHaveBeenCalledTimes(2);
  });
});
