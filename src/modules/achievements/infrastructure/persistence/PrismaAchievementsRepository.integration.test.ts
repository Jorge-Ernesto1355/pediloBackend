import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GetAchievements } from '../../application/useCases/GetAchievements.js';
import { MarkAchievementsSeen } from '../../application/useCases/MarkAchievementsSeen.js';
import { PrismaAchievementsRepository } from './PrismaAchievementsRepository.js';

// Integración con PostgreSQL real (funciones de ventana, zonas horarias y arreglos). Solo con:
//   RUN_ACHIEVEMENTS_DATABASE_INTEGRATION=true ACHIEVEMENTS_TEST_DATABASE_URL=postgresql://…/<base de pruebas>
// y únicamente contra una base local o cuyo nombre indique pruebas (nunca producción).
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

const databaseUrl = process.env.ACHIEVEMENTS_TEST_DATABASE_URL;
const enabled =
  process.env.RUN_ACHIEVEMENTS_DATABASE_INTEGRATION === 'true' &&
  isDedicatedTestDatabase(databaseUrl);
const describeDatabase = enabled ? describe : describe.skip;

describeDatabase('Logros · PostgreSQL (integración)', () => {
  // Se crean en beforeAll: con la prueba desactivada no hay URL y Prisma no debe arrancar.
  let prisma: PrismaClient;
  let getAchievements: GetAchievements;
  let markSeen: MarkAchievementsSeen;
  const suffix = randomUUID().slice(0, 8);
  const businessId = `ach-business-${suffix}`;
  const userId = `ach-user-${suffix}`;
  // Miércoles 2 de diciembre, 14:00 en Ciudad de México.
  const now = new Date('2026-12-02T20:00:00Z');
  let orderNumber = 0;

  async function order(input: {
    at: string;
    total: number;
    status?: 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELLED';
    source?: 'PUBLIC' | 'RESTAURANT';
    customerPhone?: string;
    customerId?: string;
  }) {
    orderNumber += 1;
    await prisma.order.create({
      data: {
        businessId,
        orderNumber,
        status: input.status ?? 'READY',
        source: input.source ?? 'PUBLIC',
        subtotal: new Prisma.Decimal(input.total),
        total: new Prisma.Decimal(input.total),
        customerPhone: input.customerPhone ?? null,
        customerId: input.customerId ?? null,
        createdAt: new Date(input.at),
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const repository = new PrismaAchievementsRepository(prisma);
    getAchievements = new GetAchievements(repository);
    markSeen = new MarkAchievementsSeen(repository);
    await prisma.business.create({
      data: {
        id: businessId,
        name: 'Taquería de prueba',
        slug: `taqueria-prueba-${suffix}`,
        createdAt: new Date('2026-11-01T12:00:00Z'),
        settings: { create: { timezone: 'America/Mexico_City' } },
      },
    });
    await prisma.user.create({
      data: {
        id: userId,
        name: 'Dueño',
        email: `owner-${suffix}@example.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        businessId,
      },
    });
    const customerB = await prisma.customer.create({
      data: { businessId, phone: '5598765432', name: 'Cliente B' },
    });

    await order({ at: '2026-11-10T18:00:00Z', total: 300, customerPhone: '+52 1 55 1234 5678' });
    await order({ at: '2026-11-17T18:00:00Z', total: 400, customerPhone: '5512345678' });
    await order({
      at: '2026-11-24T18:00:00Z',
      total: 200,
      source: 'RESTAURANT',
      customerId: customerB.id,
    });
    await order({ at: '2026-12-01T18:00:00Z', total: 250, customerPhone: '55 1234 5678' });
    // 21:00 del 1 de diciembre en CDMX: cuenta para ese día, no para el 2.
    await order({ at: '2026-12-02T03:00:00Z', total: 100, customerPhone: '55-9876-5432' });
    await order({ at: '2026-12-02T10:00:00Z', total: 5000, status: 'CANCELLED' });
    await order({ at: '2026-12-02T17:00:00Z', total: 50, source: 'RESTAURANT' });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.business.deleteMany({ where: { id: businessId } });
    await prisma.$disconnect();
  });

  it('calcula avance, fechas reales, racha y récords con la misma regla que Ventas', async () => {
    const result = await getAchievements.execute(userId, now);
    const track = (key: string) => result.tracks.find((item) => item.key === key)!;
    const achievement = (trackKey: string, key: string) =>
      track(trackKey).achievements.find((item) => item.key === key)!;

    expect(result.businessName).toBe('Taquería de prueba');
    expect(track('orders').current).toBe(6);
    expect(track('sales').current).toBe(1300);
    expect(track('link').current).toBe(4);
    expect(track('customers').current).toBe(2);
    expect(track('returning').current).toBe(2);
    expect(track('fan').current).toBe(3);
    expect(result.streak).toEqual({ current: 4, longest: 4, activeThisWeek: true });

    expect(achievement('orders', 'orders.1').unlockedAt).toBe('2026-11-10T18:00:00.000Z');
    expect(achievement('sales', 'sales.1000').unlockedAt).toBe('2026-12-01T18:00:00.000Z');
    expect(achievement('returning', 'returning.1').unlockedAt).toBe('2026-11-17T18:00:00.000Z');
    expect(achievement('streak', 'streak.4').unlockedAt).toBe('2026-12-01T18:00:00.000Z');
    expect(achievement('link', 'link.1').retroactive).toBe(true);
    expect(achievement('sales', 'sales.1000').retroactive).toBe(false);
    expect(achievement('orders', 'orders.10')).toMatchObject({
      unlockedAt: null,
      progress: { current: 6, target: 10 },
    });

    expect(result.records).toEqual([
      {
        key: 'bestDaySales',
        value: 400,
        period: '2026-11-17',
        previous: { value: 350, period: '2026-12-01' },
        isCurrent: false,
      },
      {
        key: 'bestDayOrders',
        value: 2,
        period: '2026-12-01',
        previous: { value: 1, period: '2026-11-10' },
        isCurrent: false,
      },
      {
        // Empate de $400: el récord sigue siendo la semana más antigua.
        key: 'bestWeekSales',
        value: 400,
        period: '2026-11-16',
        previous: { value: 400, period: '2026-11-30' },
        isCurrent: false,
      },
    ]);
  });

  it('guarda los logros una sola vez y recuerda cuáles ya se vieron', async () => {
    const first = await prisma.businessAchievement.count({ where: { businessId } });
    expect(first).toBeGreaterThan(0);

    await markSeen.execute(userId, ['orders.1', 'no.existe'], now);
    const again = await getAchievements.execute(userId, new Date(now.getTime() + 60_000));
    const orders = again.tracks.find((item) => item.key === 'orders')!;

    expect(await prisma.businessAchievement.count({ where: { businessId } })).toBe(first);
    expect(orders.achievements[0]).toMatchObject({ key: 'orders.1', seen: true });
    expect(again.summary.unlocked).toBe(first);
  });
});
