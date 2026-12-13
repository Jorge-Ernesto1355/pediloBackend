import type { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_TIMEZONE, type WeeklyShifts } from '../../domain/openingHours.js';
import type { HoursRepository, StoredHours } from '../../application/ports/HoursRepository.js';

const scheduleSelect = {
  days: true,
  openTime: true,
  closeTime: true,
  shifts: true,
  isClosed: true,
  closedUntil: true,
  lastOrderMinutes: true,
} satisfies Prisma.BusinessScheduleSelect;

const businessSelect = {
  id: true,
  publicMenuEnabled: true,
  settings: { select: { timezone: true } },
  businessSchedule: { select: scheduleSelect },
} satisfies Prisma.BusinessSelect;

type BusinessRow = Prisma.BusinessGetPayload<{ select: typeof businessSelect }>;

function toStored(row: BusinessRow): StoredHours {
  return {
    businessId: row.id,
    publicMenuEnabled: row.publicMenuEnabled,
    timezone: row.settings?.timezone || DEFAULT_TIMEZONE,
    schedule: row.businessSchedule,
  };
}

export class PrismaHoursRepository implements HoursRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findForOwner(ownerUserId: string): Promise<StoredHours | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: { business: { select: businessSelect } },
    });
    return user?.business ? toStored(user.business) : null;
  }

  async findForBusiness(businessId: string): Promise<StoredHours | null> {
    const row = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: businessSelect,
    });
    return row ? toStored(row) : null;
  }

  private async upsertSchedule(
    businessId: string,
    data: Prisma.BusinessScheduleUncheckedUpdateInput,
    createDefaults: { days: Prisma.InputJsonValue; openTime: string; closeTime: string },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.businessSchedule.findUnique({
        where: { businessId },
        select: { id: true },
      });
      if (existing) {
        await tx.businessSchedule.update({ where: { id: existing.id }, data });
        return;
      }
      const created = await tx.businessSchedule.create({
        data: {
          ...createDefaults,
          ...(data as Omit<Prisma.BusinessScheduleUncheckedCreateInput, 'businessId'>),
          businessId,
        },
        select: { id: true },
      });
      await tx.business.update({ where: { id: businessId }, data: { scheduleId: created.id } });
    });
  }

  async saveWeek(
    businessId: string,
    input: {
      week: WeeklyShifts;
      lastOrderMinutes: number;
      legacy: { days: unknown; openTime: string; closeTime: string };
    },
  ): Promise<void> {
    const legacy = {
      days: input.legacy.days as Prisma.InputJsonValue,
      openTime: input.legacy.openTime,
      closeTime: input.legacy.closeTime,
    };
    await this.upsertSchedule(
      businessId,
      {
        ...legacy,
        shifts: input.week as unknown as Prisma.InputJsonValue,
        lastOrderMinutes: input.lastOrderMinutes,
      },
      legacy,
    );
  }

  async setManualClosed(
    businessId: string,
    input: { isClosed: boolean; closedUntil: Date | null },
  ): Promise<void> {
    // Sin horario guardado se crea uno sin días: sigue contando como "sin horario".
    await this.upsertSchedule(businessId, input, {
      days: [],
      openTime: '09:00',
      closeTime: '18:00',
    });
  }

  async setPublicMenuEnabled(businessId: string, enabled: boolean): Promise<void> {
    await this.prisma.business.update({
      where: { id: businessId },
      data: { publicMenuEnabled: enabled },
    });
  }
}
