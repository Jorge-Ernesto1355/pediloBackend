import { User } from '@/modules/auth/domain/entities/User.js';
import { CacheCrypto } from '@/shared/cache/CacheCrypto.js';
import { redisConnection } from '@/shared/cache/RedisConnection.js';
import { withRedisTimeout } from '@/shared/cache/redisTimeout.js';
import { env } from '@/shared/config/env.js';

export interface AuthCacheRedis {
  mGet(keys: string[]): Promise<(string | null)[]>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export interface AuthCacheConnection {
  get(): AuthCacheRedis | null;
}

/** What other modules need to keep the cache consistent after writing users or sessions. */
export interface AuthUserCacheInvalidator {
  invalidateUser(userId: string): Promise<void>;
  revokeSessions(tokens: string[]): Promise<void>;
}

/** A validated session lives at most this long in Redis (or less if it expires sooner). */
export const SESSION_TTL_SECONDS = 5 * 60;
export const USER_PROFILE_TTL_SECONDS = 10 * 60;
/** Versions must outlive every entry they guard; see `BUMP_VERSION_AND_DELETE`. */
const VERSION_TTL_SECONDS = Math.max(SESSION_TTL_SECONDS, USER_PROFILE_TTL_SECONDS) + 60;
const KEY_PREFIX = 'pedilo:auth:v1';

/**
 * Writes KEYS[1] only if every guard key KEYS[2..n] still holds its expected version ARGV[3..].
 * Closes the race where a session is revoked (or a user changed) while a request was reading
 * PostgreSQL: the stale value read before the change is never written to Redis afterwards.
 */
export const SET_IF_VERSIONS_SCRIPT = `
  for i = 2, #KEYS do
    if (redis.call('GET', KEYS[i]) or '0') ~= ARGV[i + 1] then return 0 end
  end
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  return 1
`;

/**
 * Bumps the version in KEYS[1] and deletes the guarded entries KEYS[2..n] atomically. The version
 * expires after every entry written under its previous value, so it can safely reset to 0.
 */
export const BUMP_VERSION_AND_DELETE_SCRIPT = `
  local version = redis.call('INCR', KEYS[1])
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  for i = 2, #KEYS do redis.call('DEL', KEYS[i]) end
  return version
`;

export type SessionLookup =
  | { status: 'hit'; userId: string }
  | { status: 'miss'; revocationVersion: string }
  | { status: 'revoked' }
  | { status: 'unavailable' };

type Versioned<T> = { v: string; d: T };
type CachedSession = { u: string; x: number };
type CachedUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  createdAt: string;
  businessId: string | null;
};
/** better-auth's GET /api/auth/get-session body, bound to the user version it was read under. */
type CachedSessionResponse = { u: string; x: number; v: string; b: string };

export type SessionResponseLookup =
  | { status: 'hit'; body: string }
  | { status: 'miss'; revocationVersion: string }
  | { status: 'revoked' }
  | { status: 'unavailable' };

/**
 * Encrypted Redis cache for authentication: validated sessions (every `requireAuth`), the user
 * behind them (/me) and better-auth's GET /api/auth/get-session response. Fails open: when Redis is missing, slow or returns anything unexpected the
 * caller falls back to better-auth / PostgreSQL.
 */
export class AuthUserCache implements AuthUserCacheInvalidator {
  constructor(
    private readonly crypto: CacheCrypto,
    private readonly connection: AuthCacheConnection = redisConnection,
  ) {}

  isAvailable(): boolean {
    return this.connection.get() !== null;
  }

  async lookupSession(token: string): Promise<SessionLookup> {
    const client = this.connection.get();
    if (!client || !token) return { status: 'unavailable' };
    const keys = this.sessionKeys(token);
    const values = await withRedisTimeout(client.mGet([keys.entry, keys.revoked]), null);
    if (!values) return { status: 'unavailable' };
    const [entry, revoked] = values;
    const revocationVersion = revoked ?? '0';
    if (revocationVersion !== '0') return { status: 'revoked' };
    if (entry) {
      const session = this.open<CachedSession>(entry, keys.entry);
      if (
        session &&
        typeof session.u === 'string' &&
        typeof session.x === 'number' &&
        session.x > Date.now()
      ) {
        return { status: 'hit', userId: session.u };
      }
    }
    return { status: 'miss', revocationVersion };
  }

  async storeSession(
    token: string,
    userId: string,
    expiresAt: Date,
    revocationVersion: string,
  ): Promise<void> {
    const client = this.connection.get();
    if (!client || !token || !userId) return;
    const secondsLeft = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
    const ttl = Math.min(SESSION_TTL_SECONDS, secondsLeft);
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    const keys = this.sessionKeys(token);
    const payload: CachedSession = { u: userId, x: expiresAt.getTime() };
    await this.setIfVersions(client, keys.entry, payload, ttl, [[keys.revoked, revocationVersion]]);
  }

  async revokeSession(token: string): Promise<void> {
    const client = this.connection.get();
    if (!client || !token) return;
    const keys = this.sessionKeys(token);
    await withRedisTimeout(
      client.eval(BUMP_VERSION_AND_DELETE_SCRIPT, {
        keys: [keys.revoked, keys.entry, keys.response],
        arguments: [String(VERSION_TTL_SECONDS)],
      }),
      null,
    );
  }

  async revokeSessions(tokens: string[]): Promise<void> {
    await Promise.all(tokens.map((token) => this.revokeSession(token)));
  }

  /** Cached GET /api/auth/get-session body for this exact session token. */
  async lookupSessionResponse(token: string): Promise<SessionResponseLookup> {
    const client = this.connection.get();
    if (!client || !token) return { status: 'unavailable' };
    const keys = this.sessionKeys(token);
    const values = await withRedisTimeout(client.mGet([keys.response, keys.revoked]), null);
    if (!values) return { status: 'unavailable' };
    const [raw, revoked] = values;
    const revocationVersion = revoked ?? '0';
    if (revocationVersion !== '0') return { status: 'revoked' };
    const entry = raw ? this.open<CachedSessionResponse>(raw, keys.response) : null;
    if (
      entry &&
      typeof entry.u === 'string' &&
      typeof entry.b === 'string' &&
      typeof entry.x === 'number' &&
      entry.x > Date.now()
    ) {
      // The body embeds the user (name, email...): reject it if the user changed since.
      const userVersion = await withRedisTimeout(
        client.mGet([this.userKeys(entry.u).version]),
        null,
      );
      if (userVersion && (userVersion[0] ?? '0') === entry.v) {
        return { status: 'hit', body: entry.b };
      }
    }
    return { status: 'miss', revocationVersion };
  }

  async storeSessionResponse(
    token: string,
    userId: string,
    expiresAt: Date,
    body: string,
    revocationVersion: string,
  ): Promise<void> {
    const client = this.connection.get();
    if (!client || !token || !userId) return;
    const secondsLeft = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
    const ttl = Math.min(SESSION_TTL_SECONDS, secondsLeft);
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    const keys = this.sessionKeys(token);
    const versionKey = this.userKeys(userId).version;
    const versions = await withRedisTimeout(client.mGet([versionKey]), null);
    if (!versions) return;
    const userVersion = versions[0] ?? '0';
    const payload: CachedSessionResponse = {
      u: userId,
      x: expiresAt.getTime(),
      v: userVersion,
      b: body,
    };
    await this.setIfVersions(client, keys.response, payload, ttl, [
      [keys.revoked, revocationVersion],
      [versionKey, userVersion],
    ]);
  }

  async invalidateUser(userId: string): Promise<void> {
    const client = this.connection.get();
    if (!client || !userId) return;
    const keys = this.userKeys(userId);
    await withRedisTimeout(
      client.eval(BUMP_VERSION_AND_DELETE_SCRIPT, {
        keys: [keys.version, keys.profile],
        arguments: [String(VERSION_TTL_SECONDS)],
      }),
      null,
    );
  }

  getUser(userId: string, loader: () => Promise<User | null>): Promise<User | null> {
    return this.readThrough(userId, USER_PROFILE_TTL_SECONDS, loader, {
      encode: (user) => {
        const json = user.toJSON();
        return {
          id: json.id,
          email: json.email,
          name: json.name,
          emailVerified: json.emailVerified,
          createdAt: json.createdAt.toISOString(),
          businessId: json.businessId ?? null,
        } satisfies CachedUser;
      },
      decode: (raw) => {
        const value = raw as Partial<CachedUser>;
        if (
          typeof value?.id !== 'string' ||
          value.id !== userId ||
          typeof value.email !== 'string' ||
          typeof value.name !== 'string' ||
          typeof value.emailVerified !== 'boolean' ||
          typeof value.createdAt !== 'string'
        ) {
          return null;
        }
        return User.create({
          id: value.id,
          email: value.email,
          name: value.name,
          emailVerified: value.emailVerified,
          createdAt: new Date(value.createdAt),
          businessId: typeof value.businessId === 'string' ? value.businessId : null,
        });
      },
    });
  }

  private async readThrough<T>(
    userId: string,
    ttl: number,
    loader: () => Promise<T | null>,
    codec: { encode(value: T): unknown; decode(raw: unknown): T | null },
  ): Promise<T | null> {
    const client = this.connection.get();
    if (!client || !userId) return loader();
    const keys = this.userKeys(userId);
    const values = await withRedisTimeout(client.mGet([keys.version, keys.profile]), null);
    if (!values) return loader();
    const version = values[0] ?? '0';
    const raw = values[1];
    if (raw) {
      const entry = this.open<Versioned<unknown>>(raw, keys.profile);
      const decoded = entry && entry.v === version ? codec.decode(entry.d) : null;
      if (decoded) return decoded;
    }

    const value = await loader();
    if (value) {
      const payload: Versioned<unknown> = { v: version, d: codec.encode(value) };
      await this.setIfVersions(client, keys.profile, payload, ttl, [[keys.version, version]]);
    }
    return value;
  }

  private async setIfVersions(
    client: AuthCacheRedis,
    key: string,
    payload: unknown,
    ttl: number,
    guards: [key: string, version: string][],
  ): Promise<void> {
    await withRedisTimeout(
      client.eval(SET_IF_VERSIONS_SCRIPT, {
        keys: [key, ...guards.map(([guardKey]) => guardKey)],
        arguments: [
          this.crypto.seal(JSON.stringify(payload), key),
          String(ttl),
          ...guards.map(([, version]) => version),
        ],
      }),
      null,
    );
  }

  private open<T>(raw: string, key: string): T | null {
    const plaintext = this.crypto.open(raw, key);
    if (!plaintext) return null;
    try {
      return JSON.parse(plaintext) as T;
    } catch {
      return null;
    }
  }

  private sessionKeys(token: string) {
    const id = this.crypto.digest('session', token);
    return {
      entry: `${KEY_PREFIX}:session:${id}`,
      revoked: `${KEY_PREFIX}:session:${id}:revoked`,
      response: `${KEY_PREFIX}:session:${id}:get-session`,
    };
  }

  private userKeys(userId: string) {
    const id = this.crypto.digest('user', userId);
    return {
      version: `${KEY_PREFIX}:user:${id}:version`,
      profile: `${KEY_PREFIX}:user:${id}:profile`,
    };
  }
}

export const authUserCache = new AuthUserCache(new CacheCrypto(env.BETTER_AUTH_SECRET, 'auth'));
