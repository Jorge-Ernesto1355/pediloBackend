/*
 * Horario para aceptar pedidos. Todo se calcula en la zona horaria del restaurante (nunca la del
 * servidor ni la del cliente) y con la hora actual inyectada, para poder probarlo sin el reloj.
 *
 * - Un día puede tener varios turnos (ej. 09:00–15:00 y 18:00–23:00) o ninguno (cerrado).
 * - Un turno con cierre <= apertura termina al día siguiente (ej. 18:00–02:00).
 * - El cierre es exclusivo: si cierra a las 17:00, a las 17:00 ya está cerrado.
 * - "Cerrar ahora" tiene prioridad sobre el horario hasta `closedUntil` (o hasta reabrir).
 * - `lastOrderMinutes` deja de aceptar pedidos esos minutos antes del cierre.
 */

/** Orden de Date.getDay(): 0 = domingo. */
export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type DayKey = (typeof DAY_KEYS)[number];

/** Lunes primero, como se muestra en Ajustes. */
export const WEEK_ORDER: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const DAY_LABELS: Record<DayKey, string> = {
  mon: 'Lun',
  tue: 'Mar',
  wed: 'Mié',
  thu: 'Jue',
  fri: 'Vie',
  sat: 'Sáb',
  sun: 'Dom',
};

export type Shift = { open: string; close: string };
export type WeeklyShifts = Record<DayKey, Shift[]>;

export const HOURS_LIMITS = {
  maxShiftsPerDay: 3,
  lastOrderMinutes: { min: 0, max: 240 },
} as const;

export const DEFAULT_TIMEZONE = 'America/Mazatlan';

const SPANISH_DAYS: Record<string, DayKey> = {
  lun: 'mon',
  mar: 'tue',
  mie: 'wed',
  jue: 'thu',
  vie: 'fri',
  sab: 'sat',
  dom: 'sun',
};

/** Acepta "mon", "monday", "Lun", "Miércoles"… */
export function normalizeDayKey(value: unknown): DayKey | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').slice(0, 3);
  if ((DAY_KEYS as readonly string[]).includes(key)) return key as DayKey;
  return SPANISH_DAYS[key] ?? null;
}

/** "HH:MM" → minutos del día (0–1439), o null si no es válido. */
export function parseTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function emptyWeek(): WeeklyShifts {
  return { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };
}

/** Horario simple que ya tenía el negocio: los días activos abren de openTime a closeTime. */
export function weeklyFromLegacy(days: unknown, openTime: string, closeTime: string): WeeklyShifts {
  const week = emptyWeek();
  if (parseTime(openTime) === null || parseTime(closeTime) === null) return week;
  if (!Array.isArray(days)) return week;
  for (const day of days) {
    if (!day || typeof day !== 'object') continue;
    const entry = day as { key?: unknown; label?: unknown; enabled?: unknown };
    if (entry.enabled === false) continue;
    const key = normalizeDayKey(entry.key) ?? normalizeDayKey(entry.label);
    if (key && week[key].length === 0) week[key] = [{ open: openTime, close: closeTime }];
  }
  return week;
}

/** Turnos guardados (JSON) → semana; null si no hay o no tienen la forma esperada. */
export function weeklyFromStored(value: unknown): WeeklyShifts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const week = emptyWeek();
  for (const [rawKey, rawShifts] of Object.entries(value)) {
    const key = normalizeDayKey(rawKey);
    if (!key || !Array.isArray(rawShifts)) continue;
    week[key] = rawShifts.flatMap((shift) => {
      const candidate = shift as { open?: unknown; close?: unknown };
      return parseTime(candidate.open) !== null && parseTime(candidate.close) !== null
        ? [{ open: String(candidate.open), close: String(candidate.close) }]
        : [];
    });
  }
  return week;
}

/** Mensaje de error en español si la semana no es válida; null si está bien. */
export function validateWeek(week: WeeklyShifts): string | null {
  for (const day of WEEK_ORDER) {
    const shifts = week[day];
    if (shifts.length > HOURS_LIMITS.maxShiftsPerDay)
      return `${DAY_LABELS[day]}: máximo ${HOURS_LIMITS.maxShiftsPerDay} turnos por día.`;
    const ranges: [number, number][] = [];
    for (const shift of shifts) {
      const open = parseTime(shift.open);
      const close = parseTime(shift.close);
      if (open === null || close === null) return `${DAY_LABELS[day]}: revisa las horas.`;
      if (open === close)
        return `${DAY_LABELS[day]}: la hora de cierre debe ser distinta a la de apertura.`;
      // Un turno que cruza la medianoche se extiende al día siguiente (minutos > 1440).
      ranges.push([open, close > open ? close : close + 1440]);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    for (let index = 1; index < ranges.length; index += 1)
      if (ranges[index]![0] < ranges[index - 1]![1])
        return `${DAY_LABELS[day]}: los turnos se enciman.`;
  }
  return null;
}

// ── Zona horaria ──────────────────────────────────────────────────────────────────

type LocalParts = { year: number; month: number; day: number; weekday: number; minutes: number };

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string) {
  let formatter = partsFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFormatters.set(timezone, formatter);
  }
  return formatter;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function localParts(date: Date, timezone: string): LocalParts & { seconds: number } {
  const parts = Object.fromEntries(
    formatterFor(timezone)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: WEEKDAYS[parts.weekday!] ?? 0,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    seconds: Number(parts.second),
  };
}

/** Diferencia (ms) entre la hora local de la zona y UTC en ese instante. */
function offsetMs(date: Date, timezone: string) {
  const local = localParts(date, timezone);
  const asUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    Math.floor(local.minutes / 60),
    local.minutes % 60,
    local.seconds,
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Fecha y hora local de la zona → instante UTC (correcto con cambios de horario). */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  minutes: number,
  timezone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  const first = offsetMs(new Date(guess), timezone);
  const candidate = guess - first;
  const second = offsetMs(new Date(candidate), timezone);
  return new Date(second === first ? candidate : guess - second);
}

function shiftDate(parts: { year: number; month: number; day: number }, days: number) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

type Interval = { start: Date; end: Date };

/** Turnos reales (instantes) desde ayer hasta dentro de 8 días, unidos si se tocan. */
function intervalsAround(week: WeeklyShifts, timezone: string, now: Date): Interval[] {
  const today = localParts(now, timezone);
  const intervals: Interval[] = [];
  for (let offset = -1; offset <= 8; offset += 1) {
    const date = shiftDate(today, offset);
    const weekday = (((today.weekday + offset) % 7) + 7) % 7;
    for (const shift of week[DAY_KEYS[weekday]!]) {
      const open = parseTime(shift.open);
      const close = parseTime(shift.close);
      if (open === null || close === null || open === close) continue;
      const start = zonedTimeToUtc(date.year, date.month, date.day, open, timezone);
      const endDate = close > open ? date : shiftDate(date, 1);
      const end = zonedTimeToUtc(endDate.year, endDate.month, endDate.day, close, timezone);
      if (end > start) intervals.push({ start, end });
    }
  }
  intervals.sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: Interval[] = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end;
    } else merged.push({ ...interval });
  }
  return merged;
}

// ── Estado ────────────────────────────────────────────────────────────────────────

export type OrderingReason =
  'OPEN' | 'NO_SCHEDULE' | 'MANUAL_CLOSED' | 'OUTSIDE_HOURS' | 'LAST_ORDER_PASSED';

export type OrderingStatus = {
  /** Dentro de un turno y sin cierre manual. */
  open: boolean;
  /** Se pueden crear pedidos por QR ahora mismo. */
  acceptingOrders: boolean;
  reason: OrderingReason;
  /** Fin del turno actual (si está abierto). */
  closesAt: Date | null;
  /** Último momento para pedir (closesAt menos lastOrderMinutes). */
  ordersUntil: Date | null;
  /** Siguiente momento en que vuelve a aceptar pedidos. */
  nextOpenAt: Date | null;
};

export type HoursConfig = {
  /** null = el negocio no configuró horario (se acepta siempre, como antes). */
  week: WeeklyShifts | null;
  timezone: string;
  lastOrderMinutes: number;
  manualClosed: boolean;
  closedUntil: Date | null;
};

export function evaluateOrderingStatus(config: HoursConfig, now: Date): OrderingStatus {
  const manualActive =
    config.manualClosed && (config.closedUntil === null || now < config.closedUntil);
  const intervals = config.week ? intervalsAround(config.week, config.timezone, now) : [];

  if (manualActive) {
    const from = config.closedUntil;
    const next = from ? intervals.find((interval) => interval.end > from) : undefined;
    return {
      open: false,
      acceptingOrders: false,
      reason: 'MANUAL_CLOSED',
      closesAt: null,
      ordersUntil: null,
      nextOpenAt: config.week
        ? next
          ? new Date(Math.max(next.start.getTime(), from!.getTime()))
          : null
        : from,
    };
  }

  if (!config.week)
    return {
      open: true,
      acceptingOrders: true,
      reason: 'NO_SCHEDULE',
      closesAt: null,
      ordersUntil: null,
      nextOpenAt: null,
    };

  const current = intervals.find((interval) => interval.start <= now && now < interval.end);
  if (current) {
    const ordersUntil = new Date(current.end.getTime() - config.lastOrderMinutes * 60_000);
    const accepting = now < ordersUntil;
    return {
      open: true,
      acceptingOrders: accepting,
      reason: accepting ? 'OPEN' : 'LAST_ORDER_PASSED',
      closesAt: current.end,
      ordersUntil,
      nextOpenAt: accepting
        ? null
        : (intervals.find((interval) => interval.start >= current.end)?.start ?? null),
    };
  }

  return {
    open: false,
    acceptingOrders: false,
    reason: 'OUTSIDE_HOURS',
    closesAt: null,
    ordersUntil: null,
    nextOpenAt: intervals.find((interval) => interval.start > now)?.start ?? null,
  };
}

/**
 * "Cerrar ahora": dura hasta que empieza el siguiente turno (después del actual). null si no
 * hay turnos próximos: el cierre queda hasta que el dueño reabra.
 */
export function closeNowUntil(config: HoursConfig, now: Date): Date | null {
  if (!config.week) return null;
  const intervals = intervalsAround(config.week, config.timezone, now);
  const current = intervals.find((interval) => interval.start <= now && now < interval.end);
  const after = current ? current.end : now;
  return intervals.find((interval) => interval.start > after)?.start ?? null;
}

// ── Mensajes ──────────────────────────────────────────────────────────────────────

/** "6:00 pm" en la hora local del restaurante (formato propio: estable entre versiones de ICU). */
export function formatLocalTime(date: Date, timezone: string) {
  const { minutes } = localParts(date, timezone);
  const hour24 = Math.floor(minutes / 60);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minutes % 60).padStart(2, '0')} ${hour24 < 12 ? 'am' : 'pm'}`;
}

const WEEKDAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** "hoy a las 6:00 p.m.", "mañana a las 9:00 a.m." o "el lunes a las 9:00 a.m.". */
export function describeMoment(date: Date, now: Date, timezone: string) {
  const target = localParts(date, timezone);
  const today = localParts(now, timezone);
  const dayDiff = Math.round(
    (Date.UTC(target.year, target.month - 1, target.day) -
      Date.UTC(today.year, today.month - 1, today.day)) /
      86_400_000,
  );
  const time = formatLocalTime(date, timezone);
  if (dayDiff === 0) return `hoy a las ${time}`;
  if (dayDiff === 1) return `mañana a las ${time}`;
  return `el ${WEEKDAY_NAMES[target.weekday]} a las ${time}`;
}

/** Aviso para el comensal cuando no se aceptan pedidos. */
export function closedMessage(status: OrderingStatus, now: Date, timezone: string) {
  const next = status.nextOpenAt
    ? ` Abrimos ${describeMoment(status.nextOpenAt, now, timezone)}.`
    : '';
  if (status.reason === 'LAST_ORDER_PASSED')
    return `Ya no estamos recibiendo pedidos por hoy.${next}`;
  return `Cerrado.${next}`;
}
