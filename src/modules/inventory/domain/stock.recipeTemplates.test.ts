import { describe, expect, it } from 'vitest';
import { aggregateRequirements, effectiveProductRecipe, type RecipeBook } from './stock.js';

describe('receta efectiva de un producto con recetas globales', () => {
  it('suma las recetas globales y la propia manda en el mismo ingrediente', () => {
    const base = [
      { ingredientId: 'masa', quantity: 80 },
      { ingredientId: 'queso', quantity: 20 },
    ];
    const salsa = [
      { ingredientId: 'salsa', quantity: 15 },
      { ingredientId: 'queso', quantity: 5 },
    ];
    const own = [{ ingredientId: 'queso', quantity: 40 }];

    expect(effectiveProductRecipe([], [base, salsa])).toEqual([
      { ingredientId: 'masa', quantity: 80 },
      { ingredientId: 'queso', quantity: 25 },
      { ingredientId: 'salsa', quantity: 15 },
    ]);
    expect(effectiveProductRecipe(own, [base, salsa])).toEqual([
      { ingredientId: 'masa', quantity: 80 },
      { ingredientId: 'queso', quantity: 40 },
      { ingredientId: 'salsa', quantity: 15 },
    ]);
    expect(effectiveProductRecipe(own, [])).toEqual(own);
  });

  it('"Sin queso" también quita el queso que viene de la receta global', () => {
    const book: RecipeBook = {
      byProduct: new Map([
        [
          'gordita',
          effectiveProductRecipe(
            [],
            [
              [
                { ingredientId: 'masa', quantity: 80 },
                { ingredientId: 'queso', quantity: 20 },
              ],
            ],
          ),
        ],
      ]),
      byProductOption: new Map(),
      byGlobalOption: new Map(),
    };
    const totals = aggregateRequirements(
      [{ productId: 'gordita', quantity: 2, options: [], removedIngredientIds: ['queso'] }],
      book,
    );
    expect([...totals]).toEqual([['masa', 160]]);
  });
});
