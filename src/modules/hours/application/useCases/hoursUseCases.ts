import { AppError } from '@/shared/errors/app-error.js';
import {
  DAY_LABELS,
  WEEK_ORDER,
  closeNowUntil,
  closedMessage,
  evaluateOrderingStatus,
  normalizeDayKey,
  validateWeek,
  weeklyFromLegacy,
  weeklyFromStored,
  type HoursConfig,
  type OrderingStatus,
  type WeeklyShifts,
} from '../../domain/openingHours.js';
import type { HoursRepository, StoredHours } from '../ports/HoursRepository.js';
import { hoursEvents } from '../hoursEvents.js';

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

export class HoursBusinessNotFoundError extends AppError {
  constructor() {
    super('No encontramos tu negocio.', 404, 'BUSINESS_NOT_FOUND');
  }
}

export class HoursInvalidError extends AppError {
  constructor(message: string) {
    super(message, 400, 'ORDERING_HOURS_INVALID');
  }
}

/**
 * Configuración efectiva. Prioridad: turnos guardados → horario simple (días + horas) → sin
 * horario (se acepta siempre). Un horario simple sin días activos cuenta como "sin horario".
 */
export function toConfig(stored: StoredHours): HoursConfig {
  const schedule = stored.schedule;
  if (!schedule)
    return {
      week: null,
      timezone: stored.timezone,
      lastOrderMinutes: 0,
      manualClosed: false,
      closedUntil: null,
    };
  const shifts = weeklyFromStored(schedule.shifts);
  const legacy = weeklyFromLegacy(schedule.days, schedule.openTime, schedule.closeTime);
  const legacyHasDays = WEEK_ORDER.some((day) => legacy[day].length > 0);
  return {
    week: shifts ?? (legacyHasDays ? legacy : null),
    timezone: stored.timezone,
    lastOrderMinutes: schedule.lastOrderMinutes,
    manualClosed: schedule.isClosed,
    closedUntil: schedule.closedUntil,
  };
}

/** Horario simple equivalente a los turnos (para el encabezado del menú público). */
function legacyFromWeek(week: WeeklyShifts, stored: StoredHours) {
  const existing = Array.isArray(stored.schedule?.days)
    ? (stored.schedule!.days as { key?: unknown; label?: unknown }[])
    : [];
  const byKey = new Map(
    existing.flatMap((day) => {
      const key = normalizeDayKey(day?.key) ?? normalizeDayKey(day?.label);
      return key ? [[key, day] as const] : [];
    }),
  );
  const days = WEEK_ORDER.map((key) => ({
    // Se conserva la clave y la etiqueta que ya tenía el negocio.
    key: typeof byKey.get(key)?.key === 'string' ? (byKey.get(key)!.key as string) : key,
    label:
      typeof byKey.get(key)?.label === 'string'
        ? (byKey.get(key)!.label as string)
        : DAY_LABELS[key],
    enabled: week[key].length > 0,
  }));
  const first = WEEK_ORDER.map((key) => week[key][0]).find(Boolean);
  return {
    days,
    openTime: first?.open ?? stored.schedule?.openTime ?? '09:00',
    closeTime: first?.close ?? stored.schedule?.closeTime ?? '18:00',
  };
}

export type OrderingHoursView = {
  timezone: string;
  /** null = sin horario configurado. */
  week: WeeklyShifts | null;
  lastOrderMinutes: number;
  /** "Cerrar ahora" vigente. */
  manualClosed: boolean;
  closedUntil: Date | null;
  status: OrderingStatus;
  /** Aviso para el comensal cuando no se aceptan pedidos (null si sí se aceptan). */
  message: string | null;
  /**
   * Switch del menú público. No cambia `status` (que también usan las mesas): el menú público
   * lo aplica aparte (ver toPublicMenuOrderingDTO).
   */
  publicMenuEnabled: boolean;
};

function view(stored: StoredHours, now: Date): OrderingHoursView {
  const config = toConfig(stored);
  const status = evaluateOrderingStatus(config, now);
  return {
    timezone: config.timezone,
    week: config.week,
    lastOrderMinutes: config.lastOrderMinutes,
    manualClosed: status.reason === 'MANUAL_CLOSED',
    closedUntil: status.reason === 'MANUAL_CLOSED' ? config.closedUntil : null,
    status,
    message: status.acceptingOrders ? null : closedMessage(status, now, config.timezone),
    publicMenuEnabled: stored.publicMenuEnabled,
  };
}

async function ownerHours(repository: HoursRepository, ownerUserId: string) {
  const stored = await repository.findForOwner(ownerUserId);
  if (!stored) throw new HoursBusinessNotFoundError();
  return stored;
}

export class GetOrderingHours {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string): Promise<OrderingHoursView> {
    return view(await ownerHours(this.repository, ownerUserId), this.clock());
  }
}

export class UpdateOrderingHours {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    ownerUserId: string,
    input: { week: WeeklyShifts; lastOrderMinutes: number },
  ): Promise<OrderingHoursView> {
    const stored = await ownerHours(this.repository, ownerUserId);
    const error = validateWeek(input.week);
    if (error) throw new HoursInvalidError(error);
    await this.repository.saveWeek(stored.businessId, {
      week: input.week,
      lastOrderMinutes: input.lastOrderMinutes,
      legacy: legacyFromWeek(input.week, stored),
    });
    return view(await ownerHours(this.repository, ownerUserId), this.clock());
  }
}

/** "Cerrar ahora": no se aceptan pedidos por QR hasta el siguiente turno (o hasta reabrir). */
export class CloseOrderingNow {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string): Promise<OrderingHoursView> {
    const stored = await ownerHours(this.repository, ownerUserId);
    const now = this.clock();
    await this.repository.setManualClosed(stored.businessId, {
      isClosed: true,
      closedUntil: closeNowUntil(toConfig(stored), now),
    });
    // Los pedidos por QR que nadie aceptó se rechazan de inmediato (ver servicio en mesa).
    hoursEvents.emitClosed(stored.businessId);
    return view(await ownerHours(this.repository, ownerUserId), now);
  }
}

export class ReopenOrdering {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string): Promise<OrderingHoursView> {
    const stored = await ownerHours(this.repository, ownerUserId);
    await this.repository.setManualClosed(stored.businessId, {
      isClosed: false,
      closedUntil: null,
    });
    return view(await ownerHours(this.repository, ownerUserId), this.clock());
  }
}

/** Switch del menú público: apagado se puede ver el menú pero no pedir desde él. */
export class SetPublicMenuEnabled {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, enabled: boolean): Promise<OrderingHoursView> {
    const stored = await ownerHours(this.repository, ownerUserId);
    await this.repository.setPublicMenuEnabled(stored.businessId, enabled);
    return view(await ownerHours(this.repository, ownerUserId), this.clock());
  }
}

/**
 * ÚNICO punto que decide si un restaurante acepta pedidos por QR ahora mismo. Lo usan todos
 * los endpoints públicos de mesa (pedido, llamar al mesero, cambio de mesa).
 */
export class OrderingHoursService {
  constructor(
    private readonly repository: HoursRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async statusFor(businessId: string): Promise<OrderingHoursView | null> {
    const stored = await this.repository.findForBusiness(businessId);
    return stored ? view(stored, this.clock()) : null;
  }
}
