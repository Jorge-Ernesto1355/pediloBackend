import { z } from 'zod';
import { orderItemSchema } from '@/modules/orders/presentation/http/order.schemas.js';
import { TABLE_LIMITS } from '../../domain/tableRules.js';
import { TABLE_MOVE_LIMITS } from '../../domain/tableOrderLimits.js';

const { number, capacity, maxBatch } = TABLE_LIMITS;

const tableNumber = z
  .number()
  .int('Usa un número entero.')
  .min(number.min, `El número va de ${number.min} a ${number.max}.`)
  .max(number.max, `El número va de ${number.min} a ${number.max}.`);

const tableCapacity = z
  .number()
  .int('Usa un número entero de personas.')
  .min(capacity.min, `La capacidad va de ${capacity.min} a ${capacity.max} personas.`)
  .max(capacity.max, `La capacidad va de ${capacity.min} a ${capacity.max} personas.`);

export const tableParamsSchema = z.object({ tableId: z.string().trim().min(1).max(128) }).strict();

export const createTableSchema = z
  .object({ number: tableNumber, capacity: tableCapacity })
  .strict();

export const createTablesBatchSchema = z
  .object({ from: tableNumber, to: tableNumber, capacity: tableCapacity })
  .strict()
  .refine((value) => value.to >= value.from, {
    message: 'El último número debe ser mayor o igual al primero.',
    path: ['to'],
  })
  .refine((value) => value.to - value.from + 1 <= maxBatch, {
    message: `Puedes crear hasta ${maxBatch} mesas a la vez.`,
    path: ['to'],
  });

export const updateTableSchema = z
  .object({ number: tableNumber.optional(), capacity: tableCapacity.optional() })
  .strict()
  .refine((value) => value.number !== undefined || value.capacity !== undefined, {
    message: 'No hay cambios para guardar.',
  });

// ── Comensal (público) ───────────────────────────────────────────────────────────

/** El formato exacto se valida en el caso de uso; aquí solo se limita el tamaño. */
export const qrTokenParamsSchema = z.object({ token: z.string().min(1).max(64) }).strict();

export const dinerOrderParamsSchema = z
  .object({ token: z.string().min(1).max(64), orderId: z.string().trim().min(1).max(128) })
  .strict();

export const dinerSessionBodySchema = z
  .object({ dinerToken: z.string().max(64).optional() })
  .strict();

/** Pedido del comensal: solo productos y una nota. Nunca nombre, teléfono ni pago. */
export const dinerOrderSchema = z
  .object({
    items: z.array(orderItemSchema).min(1).max(50),
    notes: z
      .string()
      .trim()
      .max(200, 'La nota puede tener hasta 200 caracteres.')
      .transform((value) => value || null)
      .nullable()
      .optional(),
    expectedSubtotal: z.number().finite().nonnegative().optional(),
    acceptPriceChange: z.boolean().optional(),
  })
  .strict();

// ── Llamadas y cambio de mesa ────────────────────────────────────────────────────

const { partySize } = TABLE_MOVE_LIMITS;
const partySizeSchema = z.coerce
  .number()
  .int('Usa un número entero de personas.')
  .min(partySize.min, `Son de ${partySize.min} a ${partySize.max} personas.`)
  .max(partySize.max, `Son de ${partySize.min} a ${partySize.max} personas.`);

export const tableCallBodySchema = z.object({ type: z.enum(['WAITER', 'BILL']) }).strict();

export const moveOptionsQuerySchema = z.object({ partySize: partySizeSchema }).strict();

export const dinerMoveBodySchema = z
  .object({ tableNumber: z.number().int().min(1).max(999), partySize: partySizeSchema })
  .strict();

export const dinerMoveRequestParamsSchema = z
  .object({ token: z.string().min(1).max(64), requestId: z.string().trim().min(1).max(128) })
  .strict();

export const callParamsSchema = z.object({ callId: z.string().trim().min(1).max(128) }).strict();

export const moveRequestParamsSchema = z
  .object({ requestId: z.string().trim().min(1).max(128) })
  .strict();

export const staffMoveBodySchema = z
  .object({
    toTableId: z.string().trim().min(1).max(128),
    mode: z.enum(['FULL', 'MERGE', 'PARTIAL']),
    orderIds: z.array(z.string().trim().min(1).max(128)).max(100).default([]),
    dinerSessionIds: z.array(z.string().trim().min(1).max(128)).max(50).default([]),
    partySize: partySizeSchema,
    force: z.boolean().default(false),
    reason: z
      .string()
      .trim()
      .max(200, 'El motivo puede tener hasta 200 caracteres.')
      .transform((value) => value || null)
      .nullable()
      .default(null),
  })
  .strict();

/** "Cuentas anteriores" de una mesa, por páginas (cursor = id de la última cuenta vista). */
export const pastSessionsQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).max(128).optional(),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

/** Resumen del día de una mesa: AAAA-MM-DD (hoy si se omite; la validez real la revisa el caso de uso). */
export const tableDayQuerySchema = z
  .object({ date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .strict();

/** Ajustes de mesas del restaurante. */
export const tableSettingsSchema = z.object({ activationRequired: z.boolean() }).strict();
