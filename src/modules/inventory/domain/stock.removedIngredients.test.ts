import { describe, expect, it } from 'vitest';
import { aggregateRequirements, type RecipeBook } from './stock.js';

describe('aggregateRequirements with removed ingredients ("Sin cebolla")', () => {
  const book: RecipeBook = {
    byProduct: new Map([
      [
        'burger',
        [
          { ingredientId: 'meat', quantity: 150 },
          { ingredientId: 'bun', quantity: 1 },
        ],
      ],
    ]),
    byProductOption: new Map(),
    byGlobalOption: new Map([
      [
        'bacon',
        [
          { ingredientId: 'bacon', quantity: 20 },
          { ingredientId: 'meat', quantity: 10 },
        ],
      ],
    ]),
  };

  it('skips the product recipe ingredients removed on that item only', () => {
    const totals = aggregateRequirements(
      [
        {
          productId: 'burger',
          quantity: 2,
          options: [{ globalOptionId: 'bacon' }],
          removedIngredientIds: ['meat'],
        },
        { productId: 'burger', quantity: 1, options: [] },
      ],
      book,
    );
    // The removed meat is not consumed for the 2 customised burgers, but the bacon extra
    // keeps its own recipe (10 g of meat each) and the plain burger keeps its 150 g.
    expect(Object.fromEntries(totals)).toEqual({ meat: 170, bun: 3, bacon: 40 });
  });
});
