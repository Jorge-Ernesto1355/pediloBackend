import { describe, expect, it } from 'vitest';
import type { BlockRecord, RateLimitStore } from './PublicRateLimiter.js';
import { PublicRateLimiter } from './PublicRateLimiter.js';
import { PUBLIC_RATE_RULES } from '../domain/publicRateLimitConfig.js';

/** Almacenamiento en memoria con la misma semántica que el de PostgreSQL. */
class MemoryStore implements RateLimitStore {
  buckets = new Map<string, { count: number; windowEndsAt: number }>();
  blocks: Array<BlockRecord & { createdAt: Date }> = [];
  rejections: Date[] = [];

  async activeBlockUntil(keys: string[], now: Date) {
    const active = this.blocks.filter(
      (block) => keys.includes(block.key) && block.blockedUntil > now,
    );
    if (!active.length) return null;
    return new Date(Math.max(...active.map((block) => block.blockedUntil.getTime())));
  }

  async hit(entries: Array<{ key: string; windowSeconds: number }>, now: Date) {
    const result = new Map<string, { count: number; windowEndsAt: number }>();
    for (const { key, windowSeconds } of entries) {
      const current = this.buckets.get(key);
      const next =
        !current || current.windowEndsAt <= now.getTime()
          ? { count: 1, windowEndsAt: now.getTime() + windowSeconds * 1000 }
          : { count: current.count + 1, windowEndsAt: current.windowEndsAt };
      this.buckets.set(key, next);
      result.set(key, next);
    }
    return result;
  }

  async strikesSince(key: string, since: Date) {
    return this.blocks.filter((block) => block.key === key && block.createdAt >= since).length;
  }

  async lastBlockAt(key: string) {
    const mine = this.blocks.filter((block) => block.key === key);
    return mine.length ? mine[mine.length - 1]!.createdAt : null;
  }

  async block(record: BlockRecord, now: Date) {
    this.blocks.push({ ...record, createdAt: now });
    const bucket = this.buckets.get(record.key);
    if (bucket) bucket.windowEndsAt = record.blockedUntil.getTime();
  }

  async staffRejectionsSince(_diner: string, since: Date) {
    return this.rejections.filter((at) => at >= since).length;
  }

  async cleanup() {
    return { buckets: 0, blocks: 0 };
  }
}

function setup() {
  let now = new Date('2026-11-25T18:00:00.000Z');
  const store = new MemoryStore();
  const limiter = new PublicRateLimiter(store, () => now);
  return {
    store,
    limiter,
    advance(seconds: number) {
      now = new Date(now.getTime() + seconds * 1000);
    },
  };
}

const subject = { ip: 'ip-a', diner: 'diner-a', table: 'table-1', restaurant: 'business-1' };

describe('Limitador por capas de los endpoints públicos de mesa', () => {
  it('deja pasar hasta el límite del comensal y luego bloquea 5 min con Retry-After', async () => {
    const { limiter, store } = setup();
    const limit = PUBLIC_RATE_RULES.order.find((rule) => rule.scope === 'diner')!.limit;
    for (let index = 0; index < limit; index += 1)
      expect(await limiter.check('order', subject)).toEqual({ allowed: true });
    expect(await limiter.check('order', subject)).toEqual({
      allowed: false,
      retryAfterSeconds: 300,
    });
    expect(store.blocks).toHaveLength(1);
    expect(store.blocks[0]).toMatchObject({
      key: 'order:diner:diner-a',
      scope: 'diner',
      reason: 'RATE_LIMIT',
      level: 1,
      ipHash: 'ip-a',
      businessId: 'business-1',
    });
    // Otro comensal de la misma mesa sigue pudiendo pedir.
    expect(await limiter.check('order', { ...subject, diner: 'diner-b' })).toEqual({
      allowed: true,
    });
  });

  it('el bloqueo es progresivo: 5 min, 30 min y 2 h dentro de 24 h', async () => {
    const { limiter, advance } = setup();
    const hammer = async () => {
      let decision = await limiter.check('call', subject);
      while (decision.allowed) decision = await limiter.check('call', subject);
      return decision.retryAfterSeconds;
    };
    expect(await hammer()).toBe(300);
    advance(300 + 600); // termina el bloqueo y la ventana de 10 min
    expect(await hammer()).toBe(1800);
    advance(1800 + 600);
    expect(await hammer()).toBe(7200);
    advance(7200 + 600);
    expect(await hammer()).toBe(7200);
    // Pasadas 24 h sin bloqueos, vuelve a empezar en 5 min.
    advance(24 * 3600 + 1);
    expect(await hammer()).toBe(300);
  });

  it('mientras hay bloqueo responde lo que falta, sin contar más peticiones', async () => {
    const { limiter, advance, store } = setup();
    let decision = await limiter.check('move', subject);
    while (decision.allowed) decision = await limiter.check('move', subject);
    advance(120);
    expect(await limiter.check('move', subject)).toEqual({
      allowed: false,
      retryAfterSeconds: 180,
    });
    expect(store.blocks).toHaveLength(1);
  });

  it('las lecturas no bloquean: 429 solo hasta que termina la ventana', async () => {
    const { limiter, store, advance } = setup();
    const limit = PUBLIC_RATE_RULES.read.find((rule) => rule.scope === 'diner')!.limit;
    for (let index = 0; index < limit; index += 1) await limiter.check('read', subject);
    advance(20);
    expect(await limiter.check('read', subject)).toEqual({ allowed: false, retryAfterSeconds: 40 });
    expect(store.blocks).toHaveLength(0);
    advance(40);
    expect(await limiter.check('read', subject)).toEqual({ allowed: true });
  });

  it('la mesa tiene su propio tope: rotar sesiones de comensal no lo esquiva', async () => {
    const { limiter } = setup();
    const limit = PUBLIC_RATE_RULES.call.find((rule) => rule.scope === 'table')!.limit;
    for (let index = 0; index < limit; index += 1)
      expect(await limiter.check('call', { ...subject, diner: `diner-${index}` })).toEqual({
        allowed: true,
      });
    expect((await limiter.check('call', { ...subject, diner: 'diner-new' })).allowed).toBe(false);
  });

  it('escanear tokens que no existen bloquea a esa IP en todas las acciones', async () => {
    const { limiter } = setup();
    for (let index = 0; index < 20; index += 1)
      expect(await limiter.recordTokenMiss({ ip: 'scanner' })).toEqual({ allowed: true });
    expect(await limiter.recordTokenMiss({ ip: 'scanner' })).toEqual({
      allowed: false,
      retryAfterSeconds: 300,
    });
    expect((await limiter.check('read', { ip: 'scanner', table: 't' })).allowed).toBe(false);
    expect((await limiter.check('read', { ip: 'other', table: 't' })).allowed).toBe(true);
  });

  it('3 rechazos del mesero en 60 min bloquean al comensal; no se re-bloquea por los mismos', async () => {
    const { limiter, store, advance } = setup();
    store.rejections.push(
      new Date('2026-11-25T17:40:00.000Z'),
      new Date('2026-11-25T17:50:00.000Z'),
    );
    expect(await limiter.checkRejections(subject)).toEqual({ allowed: true });
    store.rejections.push(new Date('2026-11-25T17:59:00.000Z'));
    expect(await limiter.checkRejections(subject)).toEqual({
      allowed: false,
      retryAfterSeconds: 300,
    });
    expect(store.blocks[0]).toMatchObject({ key: 'order:diner:diner-a', reason: 'REJECTIONS' });
    // El bloqueo de pedidos aplica en check('order').
    expect((await limiter.check('order', subject)).allowed).toBe(false);
    advance(301);
    // Los rechazos anteriores al bloqueo ya no cuentan.
    expect(await limiter.checkRejections(subject)).toEqual({ allowed: true });
    expect((await limiter.check('order', subject)).allowed).toBe(true);
  });
});

describe('Limitador · ráfagas', () => {
  it('una ráfaga cuenta como una sola falta y al terminar el bloqueo se empieza de cero', async () => {
    const { limiter, store, advance } = setup();
    const decisions = await Promise.all(
      Array.from({ length: 9 }, () => limiter.check('call', subject)),
    );
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(6);
    // 9 llamadas solo cruzan la capa del comensal (6); la de la mesa (10) no.
    expect(store.blocks).toHaveLength(1);
    // En la carrera, una denegada puede llegar antes de que se guarde el bloqueo: recibe el fin
    // de la ventana (más largo, nunca más corto).
    const denied = decisions.filter((decision) => !decision.allowed);
    expect(denied).toHaveLength(3);
    for (const decision of denied)
      expect(decision.allowed === false && decision.retryAfterSeconds).toBeGreaterThanOrEqual(300);
    advance(301);
    expect(await limiter.check('call', subject)).toEqual({ allowed: true });
  });
});
