import { describe, expect, it } from 'vitest';
import {
  closedMessage,
  closeNowUntil,
  emptyWeek,
  evaluateOrderingStatus,
  validateWeek,
  weeklyFromLegacy,
  zonedTimeToUtc,
  type HoursConfig,
  type WeeklyShifts,
} from './openingHours.js';

const MZT = 'America/Mazatlan'; // UTC-7 todo el año.

/** "2026-11-24 16:59" en la zona dada → instante. */
function at(local: string, timezone = MZT) {
  const [date, time] = local.split(' ');
  const [year, month, day] = date!.split('-').map(Number);
  const [hour, minute] = time!.split(':').map(Number);
  return zonedTimeToUtc(year!, month!, day!, hour! * 60 + minute!, timezone);
}

function everyDay(open: string, close: string): WeeklyShifts {
  const week = emptyWeek();
  for (const key of Object.keys(week) as (keyof WeeklyShifts)[]) week[key] = [{ open, close }];
  return week;
}

function config(week: WeeklyShifts | null, overrides: Partial<HoursConfig> = {}): HoursConfig {
  return {
    week,
    timezone: MZT,
    lastOrderMinutes: 0,
    manualClosed: false,
    closedUntil: null,
    ...overrides,
  };
}

describe('horario para aceptar pedidos', () => {
  // 2026-11-24 es martes.
  const nineToFive = config(everyDay('09:00', '17:00'));

  it('a las 4:59 pm acepta; a las 5:00 y 5:01 pm ya no (el cierre es exclusivo)', () => {
    expect(evaluateOrderingStatus(nineToFive, at('2026-11-24 16:59')).acceptingOrders).toBe(true);
    for (const time of ['17:00', '17:01']) {
      const status = evaluateOrderingStatus(nineToFive, at(`2026-11-24 ${time}`));
      expect(status).toMatchObject({ acceptingOrders: false, reason: 'OUTSIDE_HOURS' });
      expect(status.nextOpenAt).toEqual(at('2026-11-25 09:00'));
    }
    expect(evaluateOrderingStatus(nineToFive, at('2026-11-24 08:59')).acceptingOrders).toBe(false);
    expect(evaluateOrderingStatus(nineToFive, at('2026-11-24 09:00')).acceptingOrders).toBe(true);
  });

  it('horario nocturno que cruza la medianoche (6 pm a 2 am)', () => {
    const night = config(everyDay('18:00', '02:00'));
    expect(evaluateOrderingStatus(night, at('2026-11-24 23:30')).acceptingOrders).toBe(true);
    expect(evaluateOrderingStatus(night, at('2026-11-25 01:59')).acceptingOrders).toBe(true);
    const closed = evaluateOrderingStatus(night, at('2026-11-25 02:00'));
    expect(closed.acceptingOrders).toBe(false);
    expect(closed.nextOpenAt).toEqual(at('2026-11-25 18:00'));
    expect(evaluateOrderingStatus(night, at('2026-11-24 23:30')).closesAt).toEqual(
      at('2026-11-25 02:00'),
    );
  });

  it('el turno nocturno del día anterior cuenta aunque hoy esté cerrado', () => {
    const week = emptyWeek();
    week.mon = [{ open: '20:00', close: '03:00' }]; // 2026-11-23 es lunes.
    const status = evaluateOrderingStatus(config(week), at('2026-11-24 01:00'));
    expect(status.acceptingOrders).toBe(true);
    expect(evaluateOrderingStatus(config(week), at('2026-11-24 20:00')).acceptingOrders).toBe(
      false,
    );
  });

  it('varios turnos en un día (9–15 y 18–23)', () => {
    const week = everyDay('09:00', '15:00');
    for (const key of Object.keys(week) as (keyof WeeklyShifts)[])
      week[key].push({ open: '18:00', close: '23:00' });
    const split = config(week);
    expect(evaluateOrderingStatus(split, at('2026-11-24 14:59')).acceptingOrders).toBe(true);
    const between = evaluateOrderingStatus(split, at('2026-11-24 15:30'));
    expect(between).toMatchObject({ acceptingOrders: false, reason: 'OUTSIDE_HOURS' });
    expect(between.nextOpenAt).toEqual(at('2026-11-24 18:00'));
    expect(evaluateOrderingStatus(split, at('2026-11-24 22:59')).acceptingOrders).toBe(true);
  });

  it('día cerrado: no acepta y abre el siguiente día con horario', () => {
    const week = everyDay('09:00', '17:00');
    week.tue = [];
    const status = evaluateOrderingStatus(config(week), at('2026-11-24 12:00'));
    expect(status).toMatchObject({ acceptingOrders: false, reason: 'OUTSIDE_HOURS' });
    expect(status.nextOpenAt).toEqual(at('2026-11-25 09:00'));
  });

  it('"Cerrar ahora" tiene prioridad y dura hasta el siguiente turno', () => {
    const now = at('2026-11-24 12:00');
    const until = closeNowUntil(nineToFive, now);
    expect(until).toEqual(at('2026-11-25 09:00'));
    const closed = config(everyDay('09:00', '17:00'), { manualClosed: true, closedUntil: until });
    expect(evaluateOrderingStatus(closed, now)).toMatchObject({
      acceptingOrders: false,
      reason: 'MANUAL_CLOSED',
      nextOpenAt: until,
    });
    expect(evaluateOrderingStatus(closed, at('2026-11-25 09:00')).acceptingOrders).toBe(true);
    // Sin fecha de vencimiento: cerrado hasta que el dueño reabra.
    const indefinite = config(everyDay('09:00', '17:00'), { manualClosed: true });
    expect(evaluateOrderingStatus(indefinite, at('2026-11-26 12:00')).acceptingOrders).toBe(false);
  });

  it('usa la zona horaria del restaurante, no la del servidor', () => {
    const tokyo = config(everyDay('09:00', '17:00'), { timezone: 'Asia/Tokyo' });
    const instant = new Date('2026-11-25T01:00:00Z'); // 10:00 en Tokio, 18:00 en Mazatlán.
    expect(evaluateOrderingStatus(tokyo, instant).acceptingOrders).toBe(true);
    expect(evaluateOrderingStatus(nineToFive, instant).acceptingOrders).toBe(false);
  });

  it('cambio de horario de verano (Nueva York, 8 de marzo de 2026)', () => {
    const ny = config(everyDay('09:00', '17:00'), { timezone: 'America/New_York' });
    // Antes del cambio es UTC-5; después, UTC-4.
    expect(at('2026-03-07 09:00', 'America/New_York').toISOString()).toBe(
      '2026-03-07T14:00:00.000Z',
    );
    expect(at('2026-03-08 09:00', 'America/New_York').toISOString()).toBe(
      '2026-03-08T13:00:00.000Z',
    );
    expect(evaluateOrderingStatus(ny, new Date('2026-03-08T12:59:00Z')).acceptingOrders).toBe(
      false,
    );
    expect(evaluateOrderingStatus(ny, new Date('2026-03-08T13:00:00Z')).acceptingOrders).toBe(true);
    expect(evaluateOrderingStatus(ny, new Date('2026-03-08T20:59:00Z')).acceptingOrders).toBe(true);
    expect(evaluateOrderingStatus(ny, new Date('2026-03-08T21:00:00Z')).acceptingOrders).toBe(
      false,
    );
  });

  it('deja de aceptar pedidos X minutos antes del cierre (sigue abierto)', () => {
    const lastCall = config(everyDay('18:00', '23:00'), { lastOrderMinutes: 30 });
    expect(evaluateOrderingStatus(lastCall, at('2026-11-24 22:29')).acceptingOrders).toBe(true);
    const status = evaluateOrderingStatus(lastCall, at('2026-11-24 22:30'));
    expect(status).toMatchObject({
      open: true,
      acceptingOrders: false,
      reason: 'LAST_ORDER_PASSED',
    });
    expect(status.ordersUntil).toEqual(at('2026-11-24 22:30'));
    expect(status.nextOpenAt).toEqual(at('2026-11-25 18:00'));
  });

  it('sin horario configurado acepta siempre (como antes)', () => {
    expect(evaluateOrderingStatus(config(null), at('2026-11-24 03:00'))).toMatchObject({
      acceptingOrders: true,
      reason: 'NO_SCHEDULE',
    });
  });

  it('convierte el horario simple que ya tenía el negocio (claves en inglés o español)', () => {
    const week = weeklyFromLegacy(
      [
        { key: 'mon', label: 'Lun', enabled: true },
        { key: 'tuesday', label: 'Mar', enabled: true },
        { key: 'x', label: 'Mié', enabled: true },
        { key: 'sun', label: 'Dom', enabled: false },
      ],
      '09:00',
      '17:00',
    );
    expect(week.mon).toEqual([{ open: '09:00', close: '17:00' }]);
    expect(week.tue).toHaveLength(1);
    expect(week.wed).toHaveLength(1);
    expect(week.sun).toEqual([]);
  });

  it('valida turnos encimados, horas iguales y máximo de turnos', () => {
    const week = emptyWeek();
    week.fri = [
      { open: '09:00', close: '15:00' },
      { open: '14:00', close: '18:00' },
    ];
    expect(validateWeek(week)).toBe('Vie: los turnos se enciman.');
    week.fri = [{ open: '09:00', close: '09:00' }];
    expect(validateWeek(week)).toMatch(/distinta/);
    week.fri = Array.from({ length: 4 }, (_, index) => ({
      open: `0${index}:00`,
      close: `0${index}:30`,
    }));
    expect(validateWeek(week)).toMatch(/máximo 3/);
    week.fri = [
      { open: '09:00', close: '15:00' },
      { open: '18:00', close: '02:00' },
    ];
    expect(validateWeek(week)).toBeNull();
  });

  it('mensaje para el comensal con la siguiente apertura', () => {
    const night = config(everyDay('18:00', '23:00'));
    const now = at('2026-11-24 12:00');
    expect(closedMessage(evaluateOrderingStatus(night, now), now, MZT)).toMatch(
      /^Cerrado\. Abrimos hoy a las 6:00 pm\.$/,
    );
    const late = at('2026-11-24 23:30');
    expect(closedMessage(evaluateOrderingStatus(night, late), late, MZT)).toMatch(
      /Abrimos mañana a las 6:00 pm\./,
    );
    const week = emptyWeek();
    week.mon = [{ open: '09:00', close: '17:00' }];
    expect(closedMessage(evaluateOrderingStatus(config(week), now), now, MZT)).toMatch(
      /Abrimos el lunes a las 9:00 am\./,
    );
  });
});
