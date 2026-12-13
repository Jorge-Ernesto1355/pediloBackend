import { z } from 'zod';

/** Desechable por pieza: pesos con hasta dos decimales; null o 0 = sin cobro. */
export const packagingPriceSchema = z
  .number()
  .finite()
  .min(0)
  .max(10_000)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
    'Price must have at most two decimal places',
  )
  .nullable();

export const categoryIdSchema = z.object({ id: z.string().trim().min(1) });
export const businessIdSchema = z.object({ businessId: z.string().trim().min(1) });
export const menuIdSchema = z.object({ menuId: z.string().trim().min(1) });

export const createCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    menuId: z.string().trim().min(1),
    description: z.string().trim().max(200).nullable().optional(),
    packagingPrice: packagingPriceSchema.optional(),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(200).nullable().optional(),
    packagingPrice: packagingPriceSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export const categoryStatusSchema = z.object({ isActive: z.boolean() }).strict();
export const reorderCategoriesSchema = z
  .object({ categoryIds: z.array(z.string().trim().min(1)).max(100) })
  .strict();
export const moveAllProductsSchema = z
  .object({ targetCategoryId: z.string().trim().min(1) })
  .strict();
