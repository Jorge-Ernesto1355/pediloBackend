import type { RequestHandler, Response } from 'express';
import { env } from '@/shared/config/env.js';
import { CacheCrypto } from './CacheCrypto.js';
import { redisConnection } from './RedisConnection.js';
import { withRedisTimeout } from './redisTimeout.js';

// v2: keys use HMAC digests instead of raw user ids and values are AES-256-GCM encrypted.
const KEY_PREFIX = 'pedilo:create-menu:v2';
const TTL_SECONDS = 15 * 60;

type CachedResponse = { status: number; body: unknown };

export class CreateMenuResponseCache {
  constructor(private readonly crypto: CacheCrypto) {}

  async get(userId: string, path: string): Promise<CachedResponse | null> {
    const client = redisConnection.get();
    if (!client || !userId) return null;
    const key = this.entryKey(userId, await this.version(userId), path);
    const raw = await withRedisTimeout(client.get(key), null);
    if (!raw) return null;
    const plaintext = this.crypto.open(raw, key);
    if (plaintext) {
      try {
        const cached = JSON.parse(plaintext) as CachedResponse;
        if (typeof cached?.status === 'number') return cached;
      } catch {
        // fall through: drop the unreadable entry
      }
    }
    await withRedisTimeout(client.del(key), 0);
    return null;
  }

  async set(userId: string, path: string, value: CachedResponse): Promise<void> {
    const client = redisConnection.get();
    if (!client || !userId) return;
    const key = this.entryKey(userId, await this.version(userId), path);
    await withRedisTimeout(
      client.set(key, this.crypto.seal(JSON.stringify(value), key), { EX: TTL_SECONDS }),
      null,
    );
  }

  async invalidateUser(userId: string): Promise<void> {
    const client = redisConnection.get();
    if (!client || !userId) return;
    await withRedisTimeout(client.incr(this.versionKey(userId)), 0);
  }

  private async version(userId: string): Promise<string> {
    const client = redisConnection.get();
    if (!client) return '0';
    return (await withRedisTimeout(client.get(this.versionKey(userId)), null)) ?? '0';
  }

  private versionKey(userId: string): string {
    return `${KEY_PREFIX}:user:${this.crypto.digest('user', userId)}:version`;
  }

  private entryKey(userId: string, version: string, path: string): string {
    const user = this.crypto.digest('user', userId);
    return `${KEY_PREFIX}:user:${user}:v${version}:${this.crypto.digest('path', path)}`;
  }
}

export const createMenuResponseCache = new CreateMenuResponseCache(
  new CacheCrypto(env.BETTER_AUTH_SECRET, 'create-menu'),
);

/** Redis read-through cache for authenticated create-menu GET responses. */
export const cacheCreateMenuResponse: RequestHandler = async (request, response, next) => {
  const userId = request.user?.id;
  if (!userId || request.method !== 'GET') return next();
  // Per-user data: no CDN, proxy or browser cache may store it; Redis is the only copy.
  response.setHeader('Cache-Control', 'private, no-store');
  const path = request.originalUrl;
  const cached = await createMenuResponseCache.get(userId, path);
  if (cached) {
    response.setHeader('X-Pedilo-Cache', 'HIT');
    return response.status(cached.status).json(cached.body);
  }

  response.setHeader('X-Pedilo-Cache', 'MISS');
  const originalJson = response.json.bind(response);
  response.json = ((body: unknown) => {
    if (response.statusCode >= 200 && response.statusCode < 300) {
      void createMenuResponseCache.set(userId, path, { status: response.statusCode, body });
    }
    return originalJson(body);
  }) as Response['json'];
  return next();
};
