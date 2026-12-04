import { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '@/shared/errors/app-error.js';
import type {
  AchievementsBusiness,
  AchievementsRepository,
  BusinessRecordsData,
  PeriodTotal,
  QueriedMetric,
} from '../../application/ports/AchievementsRepository.js';
import type { MetricProgress, UnlockedAchievement } from '../../domain/evaluateAchievements.js';
import type { ActiveWeek } from '../../domain/weeklyStreak.js';

const DEFAULT_TIMEZONE = 'America/Mazatlan';

// Misma regla que Ventas (PrismaSalesRepository): los cancelados, rechazados y los que siguen
// esperando no cuentan. Así "100 pedidos" coincide con lo que el negocio ve en sus ventas.
const saleStatuses = Prisma.join(
  ['PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED'].map(
    (status) => Prisma.sql`${status}::"OrderStatus"`,
  ),
);

interface NthRow {
  n: bigint | number;
  ts: Date;
  total: bigint | number;
}

interface CumulativeRow {
  threshold: number;
  ts: Date | null;
  total: Prisma.Decimal | number | null;
}

interface PeriodRow {
  period: string;
  sales: Prisma.Decimal | number | null;
  orders: bigint | number;
}

interface WeekRow {
  weekStart: string;
  firstOrderAt: Date;
}

export class PrismaAchievementsRepository implements AchievementsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findBusiness(ownerUserId: string): Promise<AchievementsBusiness> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: {
        businessId: true,
        business: {
          select: { name: true, createdAt: true, settings: { select: { timezone: true } } },
        },
      },
    });
    if (!user?.businessId || !user.business) {
      throw new AppError('Business not found', 404, 'BUSINESS_NOT_FOUND');
    }
    return {
      businessId: user.businessId,
      businessName: user.business.name,
      timezone: user.business.settings?.timezone || DEFAULT_TIMEZONE,
      createdAt: user.business.createdAt,
    };
  }

  async loadMetricProgress(
    businessId: string,
    thresholds: Record<QueriedMetric, number[]>,
  ): Promise<Record<QueriedMetric, MetricProgress>> {
    const saleOrders = (extra: Prisma.Sql = Prisma.empty) => Prisma.sql`
      SELECT o."createdAt" AS ts
      FROM "Order" o
      WHERE o."businessId" = ${businessId}
        AND o."status" IN (${saleStatuses})
        ${extra}
    `;
    // Un cliente se reconoce por su número (los últimos 10 dígitos), esté o no guardado en
    // Clientes. Los pedidos sin teléfono (p. ej. de una mesa) no cuentan para estas métricas.
    const customerOrders = Prisma.sql`
      SELECT o."createdAt" AS ts,
        ROW_NUMBER() OVER (PARTITION BY customer_key ORDER BY o."createdAt", o."id") AS rn
      FROM "Order" o
      LEFT JOIN "Customer" c ON c."id" = o."customerId"
      CROSS JOIN LATERAL (
        SELECT NULLIF(
          RIGHT(regexp_replace(COALESCE(c."phone", o."customerPhone", ''), '[^0-9]', '', 'g'), 10),
          ''
        ) AS customer_key
      ) k
      WHERE o."businessId" = ${businessId}
        AND o."status" IN (${saleStatuses})
        AND customer_key IS NOT NULL
    `;

    const [
      orders,
      sales,
      linkOrders,
      tableOrders,
      uniqueCustomers,
      returningCustomers,
      topCustomerOrders,
      menuVisits,
      deliveries,
      loyaltyStamps,
      loyaltyRedemptions,
    ] = await Promise.all([
      this.nthEvents(saleOrders(), thresholds.orders),
      this.cumulativeSales(businessId, thresholds.sales),
      this.nthEvents(
        saleOrders(Prisma.sql`AND o."source" = 'PUBLIC'::"OrderSource"`),
        thresholds.linkOrders,
      ),
      this.nthEvents(saleOrders(Prisma.sql`AND o."tableId" IS NOT NULL`), thresholds.tableOrders),
      this.nthEvents(
        Prisma.sql`SELECT ts FROM (${customerOrders}) co WHERE rn = 1`,
        thresholds.uniqueCustomers,
      ),
      this.nthEvents(
        Prisma.sql`SELECT ts FROM (${customerOrders}) co WHERE rn = 2`,
        thresholds.returningCustomers,
      ),
      this.topCustomer(customerOrders, thresholds.topCustomerOrders),
      this.nthEvents(
        Prisma.sql`SELECT v."visitedAt" AS ts FROM "StoreVisit" v WHERE v."businessId" = ${businessId}`,
        thresholds.menuVisits,
      ),
      this.nthEvents(
        Prisma.sql`
          SELECT d."deliveredAt" AS ts FROM "deliveries" d
          WHERE d."businessId" = ${businessId}
            AND d."status" = 'DELIVERED'::"DeliveryStatus"
            AND d."deliveredAt" IS NOT NULL
        `,
        thresholds.deliveries,
      ),
      this.nthEvents(
        Prisma.sql`
          SELECT s."createdAt" AS ts FROM "loyalty_stamps" s
          WHERE s."businessId" = ${businessId} AND s."voidedAt" IS NULL
        `,
        thresholds.loyaltyStamps,
      ),
      this.nthEvents(
        Prisma.sql`
          SELECT r."redeemedAt" AS ts FROM "loyalty_rewards" r
          WHERE r."businessId" = ${businessId}
            AND r."status" = 'REDEEMED'::"LoyaltyRewardStatus"
            AND r."redeemedAt" IS NOT NULL
        `,
        thresholds.loyaltyRedemptions,
      ),
    ]);

    return {
      orders,
      sales,
      linkOrders,
      tableOrders,
      uniqueCustomers,
      returningCustomers,
      topCustomerOrders,
      menuVisits,
      deliveries,
      loyaltyStamps,
      loyaltyRedemptions,
    };
  }

  async loadActiveWeeks(businessId: string, timezone: string): Promise<ActiveWeek[]> {
    const rows = await this.prisma.$queryRaw<WeekRow[]>(Prisma.sql`
      SELECT
        to_char(date_trunc('week', (o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}), 'YYYY-MM-DD') AS "weekStart",
        MIN(o."createdAt") AS "firstOrderAt"
      FROM "Order" o
      WHERE o."businessId" = ${businessId}
        AND o."status" IN (${saleStatuses})
      GROUP BY 1
      ORDER BY 1
    `);
    return rows.map((row) => ({ weekStart: row.weekStart, firstOrderAt: row.firstOrderAt }));
  }

  async loadRecords(businessId: string, timezone: string): Promise<BusinessRecordsData> {
    const day = Prisma.sql`to_char((o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;
    const week = Prisma.sql`to_char(date_trunc('week', (o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}), 'YYYY-MM-DD')`;
    // En un empate gana el periodo más antiguo: igualar un récord no es romperlo.
    const top = (bucket: Prisma.Sql, orderBy: Prisma.Sql) =>
      this.prisma.$queryRaw<PeriodRow[]>(Prisma.sql`
        SELECT ${bucket} AS "period", COALESCE(SUM(o."total"), 0) AS "sales", COUNT(*) AS "orders"
        FROM "Order" o
        WHERE o."businessId" = ${businessId}
          AND o."status" IN (${saleStatuses})
        GROUP BY 1
        ORDER BY ${orderBy}, 1 ASC
        LIMIT 2
      `);
    const [daysBySales, daysByOrders, weeksBySales] = await Promise.all([
      top(day, Prisma.sql`"sales" DESC`),
      top(day, Prisma.sql`"orders" DESC`),
      top(week, Prisma.sql`"sales" DESC`),
    ]);
    return {
      topDaysBySales: daysBySales.map(toPeriodTotal),
      topDaysByOrders: daysByOrders.map(toPeriodTotal),
      topWeeksBySales: weeksBySales.map(toPeriodTotal),
    };
  }

  async listUnlocked(businessId: string): Promise<UnlockedAchievement[]> {
    const rows = await this.prisma.businessAchievement.findMany({
      where: { businessId },
      select: { key: true, unlockedAt: true, value: true, retroactive: true, seenAt: true },
      orderBy: { unlockedAt: 'asc' },
    });
    return rows.map((row) => ({
      key: row.key,
      unlockedAt: row.unlockedAt,
      value: toNumber(row.value),
      retroactive: row.retroactive,
      seenAt: row.seenAt,
    }));
  }

  async saveUnlocked(
    businessId: string,
    achievements: readonly UnlockedAchievement[],
  ): Promise<void> {
    if (!achievements.length) return;
    await this.prisma.businessAchievement.createMany({
      data: achievements.map((achievement) => ({
        businessId,
        key: achievement.key,
        unlockedAt: achievement.unlockedAt,
        value: new Prisma.Decimal(achievement.value),
        retroactive: achievement.retroactive,
        seenAt: achievement.seenAt,
      })),
      skipDuplicates: true,
    });
  }

  async markSeen(businessId: string, keys: readonly string[], seenAt: Date): Promise<void> {
    await this.prisma.businessAchievement.updateMany({
      where: { businessId, key: { in: [...keys] }, seenAt: null },
      data: { seenAt },
    });
  }

  /** Total de eventos y la fecha del evento número N para cada meta N. */
  private async nthEvents(
    source: Prisma.Sql,
    thresholds: readonly number[],
  ): Promise<MetricProgress> {
    const rows = await this.prisma.$queryRaw<NthRow[]>(Prisma.sql`
      WITH events AS (${source}),
      ranked AS (
        SELECT ts, ROW_NUMBER() OVER (ORDER BY ts) AS n, COUNT(*) OVER () AS total
        FROM events
        WHERE ts IS NOT NULL
      )
      SELECT n, ts, total FROM ranked
      WHERE n = 1 OR n = ANY(${[...thresholds]}::int[])
    `);
    return toProgress(rows, thresholds);
  }

  /** El cliente que más ha pedido: fecha en que alguien llegó a N pedidos. */
  private async topCustomer(
    customerOrders: Prisma.Sql,
    thresholds: readonly number[],
  ): Promise<MetricProgress> {
    const rows = await this.prisma.$queryRaw<NthRow[]>(Prisma.sql`
      WITH co AS (${customerOrders}),
      best AS (SELECT COALESCE(MAX(rn), 0) AS total FROM co)
      SELECT co.rn AS n, MIN(co.ts) AS ts, best.total
      FROM co CROSS JOIN best
      WHERE co.rn = 1 OR co.rn = ANY(${[...thresholds]}::int[])
      GROUP BY co.rn, best.total
    `);
    return toProgress(rows, thresholds);
  }

  /** Ventas acumuladas: fecha del pedido con el que se cruzó cada meta en pesos. */
  private async cumulativeSales(
    businessId: string,
    thresholds: readonly number[],
  ): Promise<MetricProgress> {
    const rows = await this.prisma.$queryRaw<CumulativeRow[]>(Prisma.sql`
      WITH running AS (
        SELECT o."createdAt" AS ts,
          SUM(o."total") OVER (ORDER BY o."createdAt", o."id") AS amount
        FROM "Order" o
        WHERE o."businessId" = ${businessId}
          AND o."status" IN (${saleStatuses})
      ),
      goals AS (SELECT unnest(${[...thresholds]}::int[]) AS threshold)
      SELECT g.threshold,
        (SELECT MIN(r.ts) FROM running r WHERE r.amount >= g.threshold) AS ts,
        (SELECT COALESCE(MAX(r.amount), 0) FROM running r) AS total
      FROM goals g
    `);
    const crossings = new Map<number, Date>();
    for (const row of rows) if (row.ts) crossings.set(Number(row.threshold), row.ts);
    return { current: roundMoney(toNumber(rows[0]?.total)), crossings };
  }
}

function toProgress(rows: readonly NthRow[], thresholds: readonly number[]): MetricProgress {
  const wanted = new Set(thresholds);
  const crossings = new Map<number, Date>();
  for (const row of rows) {
    const n = Number(row.n);
    if (wanted.has(n)) crossings.set(n, row.ts);
  }
  return { current: toNumber(rows[0]?.total), crossings };
}

function toPeriodTotal(row: PeriodRow): PeriodTotal {
  return {
    period: row.period,
    sales: roundMoney(toNumber(row.sales)),
    orders: toNumber(row.orders),
  };
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNumber(value: Prisma.Decimal | number | bigint | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Prisma.Decimal) return value.toNumber();
  return Number(value);
}
