import { describe, expect, it } from 'vitest';
import { removableIngredientsOf, resolveRemovedIngredients } from './removedIngredients.js';

const recipe = [
  { ingredientId: 'onion', name: 'Cebolla' },
  { ingredientId: 'beef', name: 'Carne asada' },
  { ingredientId: 'cilantro', name: 'Cilantro' },
];

describe('resolveRemovedIngredients', () => {
  it('returns nothing when no ingredient is removed', () => {
    expect(resolveRemovedIngredients(recipe, undefined)).toEqual([]);
    expect(resolveRemovedIngredients(recipe, [])).toEqual([]);
  });

  it('snapshots the names of removed recipe ingredients, deduplicated and sorted', () => {
    expect(resolveRemovedIngredients(recipe, ['onion', 'cilantro', 'onion'])).toEqual([
      { ingredientId: 'onion', name: 'Cebolla' },
      { ingredientId: 'cilantro', name: 'Cilantro' },
    ]);
  });

  it('rejects an ingredient that is not part of the product recipe', () => {
    expect(resolveRemovedIngredients(recipe, ['onion', 'cheese'])).toBeNull();
    expect(resolveRemovedIngredients([], ['onion'])).toBeNull();
  });
});

describe('removableIngredientsOf', () => {
  it('joins the product recipe and its global recipes once each, without quantities', () => {
    const row = (ingredientId: string, name: string) => ({ ingredientId, ingredient: { name } });
    expect(
      removableIngredientsOf({
        recipeItems: [row('i-onion', 'Cebolla'), row('i-cheese', 'Queso')],
        recipeTemplates: [
          { template: { recipeItems: [row('i-onion', 'Cebolla'), row('i-salsa', 'Salsa')] } },
        ],
      }),
    ).toEqual([
      { ingredientId: 'i-onion', name: 'Cebolla' },
      { ingredientId: 'i-cheese', name: 'Queso' },
      { ingredientId: 'i-salsa', name: 'Salsa' },
    ]);
  });

  it('is empty for a product without recipe', () => {
    expect(removableIngredientsOf({})).toEqual([]);
  });
});
