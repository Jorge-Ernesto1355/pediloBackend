import { addDays, localDate, zonedStart, type DateParts } from '@/shared/time/business-period.js';

/** Zona horaria por defecto cuando el restaurante no configuró una (igual que en el resto del panel). */
export const DEFAULT_TABLE_TIMEZONE = 'America/Mazatlan';

export type TableDayRange = {
  /** Día calendario del restaurante, AAAA-MM-DD. */
  date: string;
  isToday: boolean;
  /** Intervalo semiabierto [start, end): de las 00:00 a las 24:00 del día, hora del restaurante. */
  start: Date;
  end: Date;
};

function format(parts: DateParts): string {
  const pad = (value: number, size: number) => String(value).padStart(size, '0');
  return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}`;
}

/** AAAA-MM-DD real (rechaza 2026-02-30); null si no es una fecha válida. */
export function parseTableDay(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return check.getUTCFullYear() === parts.year &&
    check.getUTCMonth() === parts.month - 1 &&
    check.getUTCDate() === parts.day
    ? parts
    : null;
}

/**
 * El día del resumen de una mesa: hoy si no se pide otro. Devuelve null si la fecha es
 * inválida o futura. Los días con cambio de horario duran 23 o 25 horas: el fin se calcula
 * como el inicio del día siguiente, no sumando 24 h.
 */
export function tableDayRange(
  date: string | undefined,
  timezone: string,
  now: Date,
): TableDayRange | null {
  const today = localDate(now, timezone);
  const parts = date === undefined ? today : parseTableDay(date);
  if (!parts) return null;
  const key = (value: DateParts) => value.year * 10000 + value.month * 100 + value.day;
  if (key(parts) > key(today)) return null;
  return {
    date: format(parts),
    isToday: key(parts) === key(today),
    start: zonedStart(parts, timezone),
    end: zonedStart(addDays(parts, 1), timezone),
  };
}
