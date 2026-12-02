import { describe, expect, it } from 'vitest';
import { createRestaurantOrderSchema, updateOrderSchema } from './order.schemas.js';

describe('removed recipe ingredients on an order line', () => {
  it('accepts the ingredients to leave out on restaurant orders and edits', () => {
    expect(
      createRestaurantOrderSchema.parse({
        items: [{ productId: 'p1', quantity: 2, removedIngredientIds: ['onion'] }],
      }).items[0],
    ).toMatchObject({ removedIngredientIds: ['onion'] });
    expect(
      updateOrderSchema.parse({
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'p1', quantity: 1, removedIngredientIds: [] }],
      }).items[0],
    ).toMatchObject({ removedIngredientIds: [] });
  });

  it('rejects empty ingredient ids', () => {
    expect(
      createRestaurantOrderSchema.safeParse({
        items: [{ productId: 'p1', quantity: 1, removedIngredientIds: [' '] }],
      }).success,
    ).toBe(false);
  });
});
