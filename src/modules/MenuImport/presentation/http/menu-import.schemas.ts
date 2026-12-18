import { z, type ZodIssue } from 'zod';
import type { MenuImportIssue } from '../../domain/errors/MenuImportErrors.js';
import { MENU_IMPORT_LIMITS } from '../../domain/MenuDraft.js';
import { RECIPE_SUGGESTION_RULES } from '../../domain/RecipeSuggestions.js';
import { EXTRA_GROUP_LIMITS } from '../../domain/ExtraGroups.js';
import { COMBO_LIMITS } from '../../domain/ComboSuggestions.js';

export const MENU_SCAN_MAX_IMAGES = 7;
export const MENU_SCAN_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export const menuImportParamsSchema = z.object({
  businessId: z.string().trim().min(1),
  menuId: z.string().trim().min(1),
});

const productRefSchema = z
  .object({
    categoryIndex: z.number().int().min(0),
    productIndex: z.number().int().min(0),
  })
  .strict();

const refKey = (ref: { categoryIndex: number; productIndex: number }) =>
  `${ref.categoryIndex}:${ref.productIndex}`;

const priceSchema = z
  .number()
  .finite()
  .positive()
  .max(MENU_IMPORT_LIMITS.maxPrice)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
    'Price must have at most two decimal places',
  );

export const importMenuDraftSchema = z
  .object({
    categories: z
      .array(
        z
          .object({
            existingCategoryId: z.string().trim().min(1).nullable().optional(),
            name: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.categoryName),
            products: z
              .array(
                z
                  .object({
                    name: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.productName),
                    description: z
                      .string()
                      .trim()
                      .max(MENU_IMPORT_LIMITS.productDescription)
                      .nullable()
                      .optional()
                      .transform((value) => value || null),
                    price: priceSchema,
                    // Receta propia: cantidad por porción de cada ingrediente (como en Inventario).
                    ingredients: z
                      .array(
                        z
                          .object({
                            ingredient: z
                              .string()
                              .trim()
                              .min(1)
                              .max(MENU_IMPORT_LIMITS.ingredientName),
                            quantity: z.number().finite().positive().max(1_000_000_000),
                          })
                          .strict(),
                      )
                      .max(50)
                      .optional()
                      .default([]),
                  })
                  .strict(),
              )
              .min(1)
              .max(MENU_IMPORT_LIMITS.maxProducts),
          })
          .strict(),
      )
      .min(1)
      .max(MENU_IMPORT_LIMITS.maxCategories)
      .refine(
        (categories) =>
          categories.reduce((total, category) => total + category.products.length, 0) <=
          MENU_IMPORT_LIMITS.maxProducts,
        `At most ${MENU_IMPORT_LIMITS.maxProducts} products can be imported at once`,
      ),
    // Ingredientes para el inventario (sin cantidades): opcional para clientes anteriores.
    ingredients: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.ingredientName),
            unit: z.enum(['G', 'ML', 'UNIT']),
          })
          .strict(),
      )
      .max(MENU_IMPORT_LIMITS.maxIngredients)
      .optional()
      .default([]),
    // Recetas base con cantidades por porción (mismos límites que en Inventario).
    recipes: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(RECIPE_SUGGESTION_RULES.nameMaxLength),
            existingTemplateId: z.string().trim().min(1).nullable().optional().default(null),
            lines: z
              .array(
                z
                  .object({
                    ingredient: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.ingredientName),
                    quantity: z.number().finite().positive().max(1_000_000_000),
                  })
                  .strict(),
              )
              .max(50),
            products: z
              .array(
                z
                  .object({
                    categoryIndex: z.number().int().min(0),
                    productIndex: z.number().int().min(0),
                  })
                  .strict(),
              )
              .min(1)
              .max(MENU_IMPORT_LIMITS.maxProducts),
          })
          .strict()
          // Una receta nueva necesita ingredientes; una existente solo se asigna.
          .refine((recipe) => recipe.existingTemplateId !== null || recipe.lines.length > 0, {
            message: 'A new recipe needs at least one ingredient',
            path: ['lines'],
          }),
      )
      .max(RECIPE_SUGGESTION_RULES.maxSuggestions)
      .optional()
      .default([]),
    // Extras como grupos de opciones globales (mismas reglas que el editor de opciones globales).
    extraGroups: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(EXTRA_GROUP_LIMITS.groupName),
            existingGroupId: z.string().trim().min(1).nullable().optional().default(null),
            options: z
              .array(
                z
                  .object({
                    name: z.string().trim().min(1).max(EXTRA_GROUP_LIMITS.optionName),
                    price: z.number().int().min(0).max(EXTRA_GROUP_LIMITS.maxPrice),
                    minSelections: z.number().int().min(0).max(EXTRA_GROUP_LIMITS.maxSelections),
                    maxSelections: z.number().int().min(1).max(EXTRA_GROUP_LIMITS.maxSelections),
                  })
                  .strict()
                  .refine((option) => option.maxSelections >= option.minSelections, {
                    message: 'maxSelections must be greater than or equal to minSelections',
                    path: ['maxSelections'],
                  }),
              )
              .max(EXTRA_GROUP_LIMITS.maxOptionsPerGroup),
            products: z
              .array(
                z
                  .object({
                    categoryIndex: z.number().int().min(0),
                    productIndex: z.number().int().min(0),
                  })
                  .strict(),
              )
              .max(MENU_IMPORT_LIMITS.maxProducts),
          })
          .strict()
          // Un grupo nuevo necesita extras; uno existente puede solo asignarse a productos.
          .refine((group) => group.existingGroupId !== null || group.options.length > 0, {
            message: 'A new extra group needs at least one option',
            path: ['options'],
          }),
      )
      .max(EXTRA_GROUP_LIMITS.maxGroups)
      .optional()
      .default([]),
    // Productos del payload que se guardan como combo, con los productos que incluyen.
    combos: z
      .array(
        z
          .object({
            product: productRefSchema,
            items: z
              .array(
                z
                  .object({
                    product: productRefSchema,
                    quantity: z.number().int().min(1).max(COMBO_LIMITS.maxQuantity),
                  })
                  .strict(),
              )
              .min(1)
              .max(COMBO_LIMITS.maxItemsPerCombo),
            // Lo que el cliente elige: una opción por grupo, como en el editor de combos.
            optionGroups: z
              .array(
                z
                  .object({
                    name: z.string().trim().min(1).max(COMBO_LIMITS.groupName),
                    products: z
                      .array(productRefSchema)
                      .min(COMBO_LIMITS.minChoicesPerGroup)
                      .max(COMBO_LIMITS.maxChoicesPerGroup),
                  })
                  .strict(),
              )
              .max(COMBO_LIMITS.maxOptionGroups)
              .optional()
              .default([]),
          })
          .strict()
          .superRefine((combo, ctx) => {
            const items = combo.items.map((item) => refKey(item.product));
            if (new Set(items).size !== items.length)
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['items'],
                message: 'Each product can appear only once in a combo',
              });
            const options = combo.optionGroups.flatMap((group) => group.products.map(refKey));
            // Un producto no puede ser incluido y opción, ni repetirse en varios grupos.
            if (new Set([...items, ...options]).size !== items.length + options.length)
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['optionGroups'],
                message: 'A product can be included or an option, once per combo',
              });
            if ([...items, ...options].includes(refKey(combo.product)))
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['items'],
                message: 'A combo cannot include itself',
              });
          }),
      )
      .max(MENU_IMPORT_LIMITS.maxProducts)
      .optional()
      .default([]),
  })
  .strict()
  .superRefine((body, ctx) => {
    // Un combo no puede incluir otro combo, y cada producto es combo una sola vez.
    const combos = new Map<string, number>();
    body.combos.forEach((combo, index) => {
      const key = refKey(combo.product);
      if (combos.has(key))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['combos', index, 'product'],
          message: 'A product can be one combo only',
        });
      combos.set(key, index);
    });
    body.combos.forEach((combo, index) => {
      const products = [
        ...combo.items.map((item) => item.product),
        ...combo.optionGroups.flatMap((group) => group.products),
      ];
      if (products.some((product) => combos.has(refKey(product))))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['combos', index, 'items'],
          message: 'A combo cannot include another combo',
        });
    });
  });

/** Si todos los errores son de una receta, su posición (para decir cuál); si no, `null`. */
export function recipeIssueIndex(issues: ZodIssue[]): number | null {
  return listIssueIndex(issues, 'recipes');
}

/** Si todos los errores son de un combo, su posición; si no, `null`. */
export function comboIssueIndex(issues: ZodIssue[]): number | null {
  return listIssueIndex(issues, 'combos');
}

/** Si todos los errores son de un grupo de extras, su posición; si no, `null`. */
export function extraGroupIssueIndex(issues: ZodIssue[]): number | null {
  return listIssueIndex(issues, 'extraGroups');
}

function listIssueIndex(issues: ZodIssue[], root: string): number | null {
  const [first] = issues;
  if (!first || first.path[0] !== root || typeof first.path[1] !== 'number') return null;
  return issues.every((issue) => issue.path[0] === root) ? first.path[1] : null;
}

const MAX_REPORTED_ISSUES = 20;
const PRODUCT_FIELDS = new Set(['name', 'description', 'price', 'ingredients']);

/**
 * Traduce los errores de validación del borrador a posiciones (categoría, producto, campo) con
 * un motivo genérico. Devuelve `null` si algún error no es de una categoría o un producto
 * (por ejemplo, el cuerpo completo vino mal): entonces se responde el error general.
 */
export function toImportIssues(issues: ZodIssue[]): MenuImportIssue[] | null {
  const result: MenuImportIssue[] = [];
  for (const issue of issues) {
    const [root, categoryIndex, key, productIndex, field] = issue.path;
    if (root !== 'categories' || typeof categoryIndex !== 'number') return null;
    let mapped: MenuImportIssue | null = null;
    if (key === 'name' && issue.path.length === 3) {
      mapped = { categoryIndex, productIndex: null, field: 'category', reason: textReason(issue) };
    } else if (key === 'products' && issue.path.length === 3) {
      mapped = {
        categoryIndex,
        productIndex: null,
        field: 'products',
        reason: issue.code === 'too_big' ? 'too_many' : 'required',
      };
    } else if (
      key === 'products' &&
      typeof productIndex === 'number' &&
      typeof field === 'string' &&
      PRODUCT_FIELDS.has(field) &&
      (issue.path.length === 5 || field === 'ingredients')
    ) {
      mapped = {
        categoryIndex,
        productIndex,
        field: field as 'name' | 'description' | 'price' | 'ingredients',
        reason:
          field === 'price'
            ? 'invalid_price'
            : field === 'ingredients'
              ? 'invalid_quantity'
              : textReason(issue),
      };
    }
    if (!mapped) return null;
    result.push(mapped);
    if (result.length >= MAX_REPORTED_ISSUES) break;
  }
  return result.length > 0 ? result : null;
}

function textReason(issue: ZodIssue): MenuImportIssue['reason'] {
  return issue.code === 'too_big' ? 'too_long' : 'required';
}
