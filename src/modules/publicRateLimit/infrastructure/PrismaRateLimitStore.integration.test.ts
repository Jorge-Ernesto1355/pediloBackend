import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PublicRateLimiter } from '../application/PublicRateLimiter.js';
import { PrismaRateLimitStore } from './PrismaRateLimitStore.js';

// Limitador público contra PostgreSQL real. Solo con:
//   RUN_TABLES_DATABASE_INTEGRATION=true TABLES_TEST_DATABASE_URL=postgresql://…/<base local o de pruebas>
function isDedicatedTestDatabase(connectionString: string | undefined): boolean {
  if (!connectionString) return false;
  try {
    const url = new URL(connectionString);
    const name = url.pathname.replace(/^\//, '');
    return (
      ['localhost', '127.0.0.1'].includes(url.hostname) ||
      /(^|[-_])(test|testing|e2e|scratch)([-_]|$)/i.test(name)
    );
  } catch {
    return false;
  }
}

const databaseUrl = process.env.TABLES_TEST_DATABASE_URL;
const enabled =
  process.env.RUN_TABLES_DATABASE_INTEGRATION === 'true' && isDedicatedTestDatabase(databaseUrl);
const describeDatabase = enabled ? describe : describe.skip;

describeDatabase('Limitador público · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  let store: PrismaRateLimitStore;
  const run = randomUUID().slice(0, 8);
  const subject = (suffix: string) => ({
    ip: `it-ip-${run}-${suffix}`,
    diner: `it-diner-${run}-${suffix}`,
    table: `it-table-${run}-${suffix}`,
    restaurant: `it-business-${run}`,
  });

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    store = new PrismaRateLimitStore(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: run } } });
    await prisma.rateLimitBlock.deleteMany({ where: { key: { contains: run } } });
    await prisma.$disconnect();
  });

  it('CARRERA: 40 peticiones simultáneas cuentan exacto (sin perder incrementos)', async () => {
    const key = `order:diner:it-${run}-race`;
    const now = new Date();
    const results = await Promise.all(
      Array.from({ length: 40 }, () => store.hit([{ key, windowSeconds: 600 }], now)),
    );
    const counts = results.map((map) => map.get(key)!.count).sort((a, b) => a - b);
    expect(counts).toEqual(Array.from({ length: 40 }, (_, index) => index + 1));
  });

  it('CARRERA: con peticiones simultáneas solo pasan las que caben en el límite', async () => {
    const limiter = new PublicRateLimiter(store);
    const who = subject('burst');
    const decisions = await Promise.all(
      Array.from({ length: 9 }, () => limiter.check('call', who)),
    );
    // Límite del comensal para llamadas: 6 en 10 min (9 no alcanzan el de la mesa, 10).
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(6);
    for (const decision of decisions.filter((item) => !item.allowed))
      expect(decision.allowed === false && decision.retryAfterSeconds).toBeGreaterThanOrEqual(300);
    // Una ráfaga = una sola falta (no escala el bloqueo).
    expect(await prisma.rateLimitBlock.count({ where: { key: `call:diner:${who.diner}` } })).toBe(
      1,
    );
    // Queda registrado el bloqueo, con la IP como huella.
    const logged = await prisma.rateLimitBlock.findFirstOrThrow({
      where: { key: `call:diner:${who.diner}` },
    });
    expect(logged).toMatchObject({ scope: 'diner', reason: 'RATE_LIMIT', ipHash: who.ip });
  });

  it('la ventana se reinicia al vencer y el bloqueo sigue vigente hasta su hora', async () => {
    let now = new Date('2030-01-01T12:00:00.000Z');
    const limiter = new PublicRateLimiter(store, () => now);
    const who = subject('window');
    for (let index = 0; index < 6; index += 1) await limiter.check('call', who);
    expect((await limiter.check('call', who)).allowed).toBe(false);
    now = new Date(now.getTime() + 299_000);
    expect(await limiter.check('call', who)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    now = new Date(now.getTime() + 2_000 + 600_000);
    expect(await limiter.check('call', who)).toEqual({ allowed: true });
  });

  it('la limpieza borra contadores vencidos y conserva los bloqueos recientes', async () => {
    const key = `read:ip:it-${run}-old`;
    await store.hit([{ key, windowSeconds: 1 }], new Date('2020-01-01T00:00:00.000Z'));
    await store.cleanup(new Date(), 30);
    expect(await prisma.rateLimitBucket.findUnique({ where: { key } })).toBeNull();
    expect(
      await prisma.rateLimitBlock.count({ where: { key: { contains: run } } }),
    ).toBeGreaterThan(0);
  });
});
