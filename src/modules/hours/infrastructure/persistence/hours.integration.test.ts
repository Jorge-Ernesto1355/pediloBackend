import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaBusinessRepository } from '@/modules/Business/infrastructure/persistence/PrismaBusinessRepository.js';
import { emptyWeek, zonedTimeToUtc } from '../../domain/openingHours.js';
import {
  CloseOrderingNow,
  GetOrderingHours,
  OrderingHoursService,
  ReopenOrdering,
  UpdateOrderingHours,
} from '../../application/useCases/hoursUseCases.js';
import { PrismaHoursRepository } from './PrismaHoursRepository.js';

// Horario para aceptar pedidos contra PostgreSQL real. Solo con:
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

const MZT = 'America/Mazatlan';
const mzt = (day: number, hour: number, minute = 0) =>
  zonedTimeToUtc(2026, 11, day, hour * 60 + minute, MZT); // 24 de nov. de 2026 = martes.

describeDatabase('Horario para aceptar pedidos · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  let repository: PrismaHoursRepository;
  const run = randomUUID().slice(0, 8);
  const owners: string[] = [];
  const businesses: string[] = [];

  async function ownerWithBusiness(schedule?: { openTime: string; closeTime: string }) {
    const index = owners.length;
    const userId = `hours-it-owner-${run}-${index}`;
    const businessId = `hours-it-business-${run}-${index}`;
    const now = new Date();
    await prisma.business.create({
      data: {
        id: businessId,
        name: 'Horario IT',
        slug: `hours-it-${run}-${index}`,
        settings: { create: { timezone: MZT } },
        ...(schedule
          ? {
              businessSchedule: {
                create: {
                  days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((key) => ({
                    key,
                    label: key,
                    enabled: key !== 'sun',
                  })),
                  ...schedule,
                },
              },
            }
          : {}),
      },
    });
    await prisma.user.create({
      data: {
        id: userId,
        name: 'Dueño IT',
        email: `${userId}@pedilo.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        businessId,
      },
    });
    owners.push(userId);
    businesses.push(businessId);
    return { userId, businessId };
  }

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    repository = new PrismaHoursRepository(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.business.deleteMany({ where: { id: { in: businesses } } });
    await prisma.user.deleteMany({ where: { id: { in: owners } } });
    await prisma.$disconnect();
  });

  it('usa el horario simple que ya tenía el negocio y su zona horaria', async () => {
    const { userId } = await ownerWithBusiness({ openTime: '09:00', closeTime: '17:00' });
    const at = (date: Date) => new GetOrderingHours(repository, () => date).execute(userId);
    expect((await at(mzt(24, 16, 59))).status.acceptingOrders).toBe(true);
    const closed = await at(mzt(24, 17, 0));
    expect(closed.status.acceptingOrders).toBe(false);
    expect(closed.message).toBe('Cerrado. Abrimos mañana a las 9:00 am.');
    // Domingo está desactivado.
    expect((await at(mzt(29, 12))).status.reason).toBe('OUTSIDE_HOURS');
  });

  it('guarda turnos por día y actualiza el horario simple que muestra el menú', async () => {
    const { userId, businessId } = await ownerWithBusiness({
      openTime: '09:00',
      closeTime: '17:00',
    });
    const week = emptyWeek();
    week.tue = [
      { open: '13:00', close: '16:00' },
      { open: '19:00', close: '01:00' },
    ];
    week.wed = [{ open: '13:00', close: '16:00' }];
    const saved = await new UpdateOrderingHours(repository, () => mzt(24, 23, 30)).execute(userId, {
      week,
      lastOrderMinutes: 15,
    });
    expect(saved.status).toMatchObject({ acceptingOrders: true, reason: 'OPEN' });
    expect(saved.lastOrderMinutes).toBe(15);
    const row = await prisma.businessSchedule.findUniqueOrThrow({ where: { businessId } });
    expect(row).toMatchObject({ openTime: '13:00', closeTime: '16:00', lastOrderMinutes: 15 });
    const enabled = (row.days as { key: string; enabled: boolean }[])
      .filter((day) => day.enabled)
      .map((day) => day.key);
    expect(enabled).toEqual(['tue', 'wed']);

    // A las 00:50 del miércoles (turno nocturno del martes) ya pasó la última orden.
    const late = await new GetOrderingHours(repository, () => mzt(25, 0, 50)).execute(userId);
    expect(late.status).toMatchObject({
      open: true,
      acceptingOrders: false,
      reason: 'LAST_ORDER_PASSED',
    });

    await expect(
      new UpdateOrderingHours(repository).execute(userId, {
        week: { ...week, fri: [{ open: '10:00', close: '10:00' }] },
        lastOrderMinutes: 0,
      }),
    ).rejects.toMatchObject({ code: 'ORDERING_HOURS_INVALID' });
  });

  it('"Cerrar ahora" dura hasta el siguiente turno y se puede reabrir antes', async () => {
    const { userId, businessId } = await ownerWithBusiness({
      openTime: '09:00',
      closeTime: '17:00',
    });
    const noon = mzt(24, 12);
    const closed = await new CloseOrderingNow(repository, () => noon).execute(userId);
    expect(closed).toMatchObject({ manualClosed: true, closedUntil: mzt(25, 9) });
    expect(closed.message).toBe('Cerrado. Abrimos mañana a las 9:00 am.');

    const service = (date: Date) => new OrderingHoursService(repository, () => date);
    expect((await service(mzt(24, 15)).statusFor(businessId))!.status.acceptingOrders).toBe(false);
    expect((await service(mzt(25, 9)).statusFor(businessId))!.status.acceptingOrders).toBe(true);

    const reopened = await new ReopenOrdering(repository, () => mzt(24, 13)).execute(userId);
    expect(reopened).toMatchObject({ manualClosed: false, closedUntil: null });
    expect(reopened.status.acceptingOrders).toBe(true);
  });

  it('sin horario acepta siempre; "Cerrar ahora" funciona aunque no haya horario', async () => {
    const { userId, businessId } = await ownerWithBusiness();
    const view = await new GetOrderingHours(repository, () => mzt(24, 3)).execute(userId);
    expect(view).toMatchObject({
      week: null,
      status: { acceptingOrders: true, reason: 'NO_SCHEDULE' },
    });
    await new CloseOrderingNow(repository, () => mzt(24, 3)).execute(userId);
    const status = await new OrderingHoursService(repository, () => mzt(24, 4)).statusFor(
      businessId,
    );
    expect(status!.status.reason).toBe('MANUAL_CLOSED');
    await new ReopenOrdering(repository).execute(userId);
    const after = await new OrderingHoursService(repository, () => mzt(24, 4)).statusFor(
      businessId,
    );
    expect(after!.status.reason).toBe('NO_SCHEDULE');
  });

  it('cambiar el horario simple desde el perfil descarta los turnos; guardar sin cambios no', async () => {
    const { userId, businessId } = await ownerWithBusiness({
      openTime: '09:00',
      closeTime: '17:00',
    });
    const week = emptyWeek();
    week.mon = [{ open: '08:00', close: '12:00' }];
    await new UpdateOrderingHours(repository).execute(userId, { week, lastOrderMinutes: 0 });
    const businessRepository = new PrismaBusinessRepository(prisma);
    const row = await prisma.businessSchedule.findUniqueOrThrow({ where: { businessId } });
    const sameSimple = {
      days: row.days as { key: string; label: string; enabled: boolean }[],
      openTime: row.openTime,
      closeTime: row.closeTime,
    };
    await businessRepository.update(businessId, { businessSchedule: sameSimple });
    expect(
      (await prisma.businessSchedule.findUniqueOrThrow({ where: { businessId } })).shifts,
    ).not.toBeNull();
    await businessRepository.update(businessId, {
      businessSchedule: { ...sameSimple, closeTime: '13:00' },
    });
    expect(
      (await prisma.businessSchedule.findUniqueOrThrow({ where: { businessId } })).shifts,
    ).toBeNull();
  });
});
