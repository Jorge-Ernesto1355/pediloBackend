import { describe, expect, it } from 'vitest';
import { parseTableDay, tableDayRange } from './tableDay.js';

describe('tableDayRange', () => {
  // 2026-11-27 19:30 UTC = 12:30 en Mazatlán (UTC-7, sin horario de verano).
  const now = new Date('2026-11-27T19:30:00.000Z');

  it('hoy: de las 00:00 a las 24:00 de la hora del restaurante', () => {
    const range = tableDayRange(undefined, 'America/Mazatlan', now)!;
    expect(range.date).toBe('2026-11-27');
    expect(range.isToday).toBe(true);
    expect(range.start.toISOString()).toBe('2026-11-27T07:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-11-28T07:00:00.000Z');
  });

  it('a las 23:30 locales sigue siendo el mismo día aunque en UTC ya sea el siguiente', () => {
    const late = new Date('2026-11-28T06:30:00.000Z'); // 23:30 del 27 en Mazatlán
    expect(tableDayRange(undefined, 'America/Mazatlan', late)!.date).toBe('2026-11-27');
    const justAfter = new Date('2026-11-28T07:00:00.000Z'); // 00:00 del 28
    expect(tableDayRange(undefined, 'America/Mazatlan', justAfter)!.date).toBe('2026-11-28');
  });

  it('un día anterior no es "hoy"', () => {
    const range = tableDayRange('2026-11-26', 'America/Mazatlan', now)!;
    expect(range.isToday).toBe(false);
    expect(range.start.toISOString()).toBe('2026-11-26T07:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-11-27T07:00:00.000Z');
  });

  it('rechaza fechas futuras o inválidas', () => {
    expect(tableDayRange('2026-11-28', 'America/Mazatlan', now)).toBeNull();
    expect(tableDayRange('2026-02-30', 'America/Mazatlan', now)).toBeNull();
    expect(tableDayRange('27/11/2026', 'America/Mazatlan', now)).toBeNull();
    expect(parseTableDay('2026-13-01')).toBeNull();
  });

  it('el día de cambio de horario dura 23 horas, no 24', () => {
    // EE. UU. adelantó el reloj el 2026-03-08: ese día tiene 23 h.
    const afterChange = new Date('2026-03-09T16:00:00.000Z');
    const range = tableDayRange('2026-03-08', 'America/New_York', afterChange)!;
    expect((range.end.getTime() - range.start.getTime()) / 3_600_000).toBe(23);
  });
});
