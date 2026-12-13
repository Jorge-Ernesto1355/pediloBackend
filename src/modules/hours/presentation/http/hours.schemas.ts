import { z } from 'zod';
import { HOURS_LIMITS, WEEK_ORDER } from '../../domain/openingHours.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Usa horas en formato HH:MM.');
const shift = z.object({ open: time, close: time }).strict();
const day = z
  .array(shift)
  .max(HOURS_LIMITS.maxShiftsPerDay, `Máximo ${HOURS_LIMITS.maxShiftsPerDay} turnos por día.`);

const week = z
  .object(Object.fromEntries(WEEK_ORDER.map((key) => [key, day])) as Record<string, typeof day>)
  .strict();

const { min, max } = HOURS_LIMITS.lastOrderMinutes;

export const publicMenuSchema = z.object({ enabled: z.boolean() }).strict();

export const orderingHoursSchema = z
  .object({
    week,
    lastOrderMinutes: z
      .number()
      .int('Usa minutos enteros.')
      .min(min, `De ${min} a ${max} minutos.`)
      .max(max, `De ${min} a ${max} minutos.`),
  })
  .strict();
