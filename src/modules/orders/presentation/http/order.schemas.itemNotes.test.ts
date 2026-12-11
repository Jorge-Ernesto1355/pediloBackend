import { describe, expect, it } from 'vitest';
import { createRestaurantOrderSchema, updateOrderSchema } from './order.schemas.js';

describe('kitchen comment on an order line', () => {
  it('accepts a comment on restaurant orders and edits', () => {
    expect(
      createRestaurantOrderSchema.parse({
        items: [{ productId: 'p1', quantity: 1, notes: '  semi dorado ' }],
      }).items[0],
    ).toMatchObject({ notes: 'semi dorado' });
    expect(
      updateOrderSchema.parse({
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'p1', quantity: 1, notes: '' }],
      }).items[0],
    ).toMatchObject({ notes: '' });
  });

  it('rejects comments longer than 50 characters', () => {
    expect(
      createRestaurantOrderSchema.safeParse({
        items: [{ productId: 'p1', quantity: 1, notes: 'a'.repeat(51) }],
      }).success,
    ).toBe(false);
  });
});
