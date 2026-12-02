import { describe, expect, it } from 'vitest';
import { resolveRemovedIngredients } from './removedIngredients.js';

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
