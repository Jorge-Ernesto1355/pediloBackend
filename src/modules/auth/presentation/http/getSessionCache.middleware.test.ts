import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { makeSignature } from 'better-auth/crypto';
import { CacheCrypto } from '@/shared/cache/CacheCrypto.js';
import { AuthUserCache } from '../../infrastructure/cache/AuthUserCache.js';
import { fakeAuthRedis } from '../../infrastructure/cache/fakeAuthRedis.testHelper.js';
import { createGetSessionCache, type LoadedSession } from './getSessionCache.middleware.js';

const cookie = {
  name: 'better-auth-local.session_token',
  secret: 'cookie-secret-0123456789abcdef',
};

async function signedCookie(token: string, secret = cookie.secret) {
  return `${cookie.name}=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`;
}

const sessionBody = (name = 'Ana') => ({
  session: {
    id: 'session-1',
    userId: 'user-1',
    token: 'token-1',
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  },
  user: { id: 'user-1', name, email: 'ana@pedilo.mx' },
});

function setup(options: { redisAvailable?: boolean } = {}) {
  const redis = fakeAuthRedis();
  const cache = new AuthUserCache(new CacheCrypto('server-secret-0123456789abcdef', 'auth'), {
    get: () => (options.redisAvailable === false ? null : redis),
  });
  const loadSession = vi.fn(async (_headers: Headers): Promise<LoadedSession> => ({
    result: sessionBody(),
    setCookie: [],
  }));
  const middleware = createGetSessionCache({
    cache,
    cookieConfig: async () => cookie,
    loadSession,
  });

  async function call(cookieHeader: string | undefined, url = '/api/auth/get-session') {
    const request = {
      method: 'GET',
      originalUrl: url,
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    } as unknown as Request;
    const response = {
      headers: {} as Record<string, string>,
      cookies: [] as string[],
      statusCode: 200,
      body: undefined as string | undefined,
      setHeader(name: string, value: string) {
        this.headers[name] = value;
      },
      append(_name: string, value: string) {
        this.cookies.push(value);
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      type() {
        return this;
      },
      send(body: string) {
        this.body = body;
        return this;
      },
    };
    const next = vi.fn();
    await middleware(request, response as unknown as Response, next);
    return { response, next };
  }

  return { cache, loadSession, call };
}

describe('get-session Redis cache', () => {
  it('asks better-auth once and then answers from Redis with the same body', async () => {
    const { call, loadSession } = setup();
    const header = await signedCookie('token-1');

    const first = await call(header);
    const second = await call(header);

    expect(loadSession).toHaveBeenCalledOnce();
    expect(first.response.headers['X-Pedilo-Cache']).toBe('MISS');
    expect(second.response.headers['X-Pedilo-Cache']).toBe('HIT');
    expect(second.response.body).toBe(first.response.body);
    expect(second.response.headers['Cache-Control']).toBe('private, no-store');
  });

  it('forwards better-auth Set-Cookie headers (session refresh) on a miss', async () => {
    const { call, loadSession } = setup();
    loadSession.mockResolvedValueOnce({ result: sessionBody(), setCookie: ['refreshed=1'] });

    const { response } = await call(await signedCookie('token-1'));

    expect(response.cookies).toEqual(['refreshed=1']);
  });

  it('lets better-auth handle revoked sessions so it clears the cookie', async () => {
    const { call, cache } = setup();
    const header = await signedCookie('token-1');
    await call(header);

    await cache.revokeSession('token-1');
    const { next, response } = await call(header);

    expect(next).toHaveBeenCalledOnce();
    expect(response.body).toBeUndefined();
  });

  it('refreshes the cached body when the user changes', async () => {
    const { call, cache, loadSession } = setup();
    const header = await signedCookie('token-1');
    await call(header);

    loadSession.mockResolvedValueOnce({ result: sessionBody('Ana María'), setCookie: [] });
    await cache.invalidateUser('user-1');
    const { response } = await call(header);

    expect(loadSession).toHaveBeenCalledTimes(2);
    expect(JSON.parse(response.body!).user.name).toBe('Ana María');
  });

  it('does not cache anonymous answers', async () => {
    const { call, loadSession } = setup();
    loadSession.mockResolvedValue({ result: null, setCookie: [] });
    const header = await signedCookie('token-1');

    await call(header);
    await call(header);

    expect(loadSession).toHaveBeenCalledTimes(2);
  });

  it('passes forged cookies, query parameters and a missing Redis straight to better-auth', async () => {
    const forged = await signedCookie('token-1', 'attacker-secret-0123456789');
    const valid = await signedCookie('token-1');

    expect((await setup().call(forged)).next).toHaveBeenCalledOnce();
    expect((await setup().call(undefined)).next).toHaveBeenCalledOnce();
    expect(
      (await setup().call(valid, '/api/auth/get-session?disableRefresh=true')).next,
    ).toHaveBeenCalledOnce();
    expect((await setup({ redisAvailable: false }).call(valid)).next).toHaveBeenCalledOnce();
  });
});
