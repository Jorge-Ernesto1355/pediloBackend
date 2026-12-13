import { z } from 'zod';
import {
  BUSINESS_SLUG_MAX_LENGTH,
  BUSINESS_SLUG_MIN_LENGTH,
  BUSINESS_SLUG_PATTERN,
  HIDDEN_CHARACTERS,
  HIDDEN_CHARACTERS_EXCEPT_NEWLINE,
} from '../../../domain/businessSlug.js';

/** URL pública del negocio: ver `BUSINESS_SLUG_PATTERN`. Llega ya en minúsculas o se rechaza. */
const slugSchema = z
  .string()
  .trim()
  .min(BUSINESS_SLUG_MIN_LENGTH)
  .max(BUSINESS_SLUG_MAX_LENGTH)
  .regex(BUSINESS_SLUG_PATTERN, 'Usa solo minúsculas, números y guiones (sin espacios ni "_").');

/** Texto visible sin caracteres invisibles ni de control (no disfrazan cómo se ve). */
const visibleText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_CHARACTERS.test(value), 'Tiene caracteres no permitidos.');

/** Nombre del negocio: además debe tener al menos una letra o un número ("!!!!!" no es nombre). */
const nameSchema = visibleText(40)
  .refine((value) => value.length >= 5, 'Usa al menos 5 caracteres.')
  .refine((value) => /[\p{L}\p{N}]/u.test(value), 'Incluye letras o números.');

const descriptionSchema = z
  .string()
  .trim()
  .max(300)
  .refine(
    (value) => !HIDDEN_CHARACTERS_EXCEPT_NEWLINE.test(value),
    'Tiene caracteres no permitidos.',
  );

export const businessImageTypeSchema = z.enum(['logo', 'cover']);

const businessScheduleDaySchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  enabled: z.boolean(),
});

const businessScheduleSchema = z.object({
  days: z.array(businessScheduleDaySchema),
  openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Invalid opening time format'),
  closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Invalid closing time format'),
});

const coordinatesSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

const ubicationMapsSchema = coordinatesSchema.nullable().optional();

export const createBusinessSchema = z
  .object({
    name: nameSchema,

    slug: slugSchema,

    description: descriptionSchema.optional(),

    ubication: visibleText(255).optional(),

    ubicationMaps: ubicationMapsSchema,

    businessSchedule: businessScheduleSchema.optional(),
  })
  .strict();

export const updateBusinessSchema = z
  .object({
    name: nameSchema.optional(),

    slug: slugSchema.optional(),

    description: descriptionSchema.nullable().optional(),

    ubication: visibleText(255).nullable().optional(),

    ubicationMaps: ubicationMapsSchema,

    businessSchedule: businessScheduleSchema.optional(),
  })
  .strict();

export const businessIdSchema = z.object({ id: z.string().min(1) });
// Búsqueda por slug (menú público): "/Tacos-Don-Pepe" abre "tacos-don-pepe" (las URLs solo
// existen en minúsculas) y lo que no tiene forma de slug ni llega a la base.
export const businessSlugSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(BUSINESS_SLUG_MAX_LENGTH)
    .regex(BUSINESS_SLUG_PATTERN),
});
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
