import { describe, expect, it } from 'vitest';
import {
  createRecipeTemplateSchema,
  recipeSchema,
  updateRecipeTemplateSchema,
} from './inventory.schemas.js';

const line = { ingredientId: 'masa', quantity: 80 };

describe('peticiones de recetas globales', () => {
  it('crea con nombre, ingredientes y productos opcionales', () => {
    expect(createRecipeTemplateSchema.parse({ name: '  Base gordita ', lines: [line] })).toEqual({
      name: 'Base gordita',
      lines: [line],
    });
    expect(createRecipeTemplateSchema.safeParse({ name: '', lines: [] }).success).toBe(false);
    expect(
      createRecipeTemplateSchema.safeParse({ name: 'X', lines: [], productIds: ['a', 'a'] })
        .success,
    ).toBe(false);
    expect(createRecipeTemplateSchema.safeParse({ name: 'X', lines: [], extra: 1 }).success).toBe(
      false,
    );
  });

  it('al editar pide al menos un campo', () => {
    expect(updateRecipeTemplateSchema.safeParse({}).success).toBe(false);
    expect(updateRecipeTemplateSchema.safeParse({ productIds: [] }).success).toBe(true);
  });

  it('la receta de un producto acepta sus recetas globales, sin repetir', () => {
    expect(recipeSchema.parse({ lines: [line], templateIds: ['t1'] }).templateIds).toEqual(['t1']);
    expect(recipeSchema.parse({ lines: [line] }).templateIds).toBeUndefined();
    expect(recipeSchema.safeParse({ lines: [], templateIds: ['t1', 't1'] }).success).toBe(false);
  });
});
