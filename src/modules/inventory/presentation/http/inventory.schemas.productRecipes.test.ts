import { describe, expect, it } from 'vitest';
import { productRecipesQuerySchema } from './inventory.schemas.js';

describe('productRecipesQuerySchema', () => {
  it('splits comma separated ids and ignores blanks', () => {
    expect(productRecipesQuerySchema.parse({ ids: 'a, b,,c' }).ids).toEqual(['a', 'b', 'c']);
  });

  it('rejects an empty list and more than 100 ids', () => {
    expect(productRecipesQuerySchema.safeParse({ ids: ',' }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `p${i}`).join(',');
    expect(productRecipesQuerySchema.safeParse({ ids: many }).success).toBe(false);
  });
});
