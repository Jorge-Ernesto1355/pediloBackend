import { Prisma, type PrismaClient } from '@prisma/client';
import type { BlockRecord, RateLimitStore } from '../application/PublicRateLimiter.js';

/**
 * Contadores y bloqueos en PostgreSQL (persisten entre reinicios y entre instancias).
 *
 * Contadores: una sola sentencia INSERT … ON CONFLICT para todas las capas de la petición, así
 * que el incremento es atómico aun con peticiones simultáneas. El fin de la ventana se guarda en
 * milisegundos (BIGINT) para no depender de la zona horaria de la sesión de la base.
 */
export class PrismaRateLimitStore implements RateLimitStore {
  constructor(private readonly prisma: PrismaClient) {}

  async activeBlockUntil(keys: string[], now: Date): Promise<Date | null> {
    if (!keys.length) return null;
    const block = await this.prisma.rateLimitBlock.findFirst({
      where: { key: { in: keys }, blockedUntil: { gt: now } },
      orderBy: { blockedUntil: 'desc' },
      select: { blockedUntil: true },
    });
    return block?.blockedUntil ?? null;
  }

  async hit(
    entries: Array<{ key: string; windowSeconds: number }>,
    now: Date,
  ): Promise<Map<string, { count: number; windowEndsAt: number }>> {
    const result = new Map<string, { count: number; windowEndsAt: number }>();
    if (!entries.length) return result;
    const nowMs = now.getTime();
    const keys = entries.map((entry) => entry.key);
    const ends = entries.map((entry) => BigInt(nowMs + entry.windowSeconds * 1000));
    const rows = await this.prisma.$queryRaw<
      Array<{ key: string; count: number; windowEndsAt: bigint }>
    >(Prisma.sql`
      INSERT INTO "rate_limit_buckets" ("key", "count", "windowEndsAt")
      SELECT input.key, 1, input.ends
      FROM unnest(${keys}::text[], ${ends}::bigint[]) AS input(key, ends)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "rate_limit_buckets"."windowEndsAt" <= ${BigInt(nowMs)} THEN 1
          ELSE "rate_limit_buckets"."count" + 1
        END,
        "windowEndsAt" = CASE
          WHEN "rate_limit_buckets"."windowEndsAt" <= ${BigInt(nowMs)} THEN EXCLUDED."windowEndsAt"
          ELSE "rate_limit_buckets"."windowEndsAt"
        END
      RETURNING "key", "count", "windowEndsAt"
    `);
    for (const row of rows)
      result.set(row.key, { count: Number(row.count), windowEndsAt: Number(row.windowEndsAt) });
    return result;
  }

  strikesSince(key: string, since: Date): Promise<number> {
    return this.prisma.rateLimitBlock.count({ where: { key, createdAt: { gte: since } } });
  }

  async lastBlockAt(key: string): Promise<Date | null> {
    const block = await this.prisma.rateLimitBlock.findFirst({
      where: { key },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return block?.createdAt ?? null;
  }

  async block(record: BlockRecord, now: Date): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.rateLimitBlock.create({ data: { ...record, createdAt: now } }),
      this.prisma.rateLimitBucket.updateMany({
        where: { key: record.key },
        data: { windowEndsAt: BigInt(record.blockedUntil.getTime()) },
      }),
    ]);
    // Registro operativo sin datos personales (la IP va como huella).
    console.warn(
      JSON.stringify({
        type: 'public_rate_limit_block',
        action: record.action,
        scope: record.scope,
        reason: record.reason,
        level: record.level,
        blockedUntil: record.blockedUntil.toISOString(),
        businessId: record.businessId,
      }),
    );
  }

  async staffRejectionsSince(dinerTokenHash: string, since: Date): Promise<number> {
    return this.prisma.order.count({
      where: {
        status: 'REJECTED',
        rejectedByUserId: { not: null },
        rejectedAt: { gte: since },
        dinerSession: { tokenHash: dinerTokenHash },
      },
    });
  }

  async cleanup(now: Date, keepBlocksDays: number) {
    const [buckets, blocks] = await Promise.all([
      this.prisma.rateLimitBucket.deleteMany({
        where: { windowEndsAt: { lt: BigInt(now.getTime()) } },
      }),
      this.prisma.rateLimitBlock.deleteMany({
        where: {
          createdAt: { lt: new Date(now.getTime() - keepBlocksDays * 86_400_000) },
          blockedUntil: { lt: now },
        },
      }),
    ]);
    return { buckets: buckets.count, blocks: blocks.count };
  }
}
