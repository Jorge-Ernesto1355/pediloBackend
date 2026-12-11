import { describe, expect, it } from 'vitest';
import {
  extraGroupIssueIndex,
  importMenuDraftSchema,
  recipeIssueIndex,
  toImportIssues,
} from './menu-import.schemas.js';

describe('importMenuDraftSchema', () => {
  it('accepts a reviewed draft and normalizes empty descriptions', () => {
    const parsed = importMenuDraftSchema.parse({
      categories: [
        {
          existingCategoryId: null,
          name: 'Tacos',
          products: [{ name: 'Pastor', description: '', price: 25.5 }],
        },
      ],
    });

    expect(parsed.categories[0]?.products[0]).toEqual({
      name: 'Pastor',
      description: null,
      price: 25.5,
      ingredients: [],
    });
  });

  it('rejects products without a valid price', () => {
    for (const price of [0, -1, 10.555, null]) {
      expect(
        importMenuDraftSchema.safeParse({
          categories: [{ name: 'Tacos', products: [{ name: 'Pastor', price }] }],
        }).success,
      ).toBe(false);
    }
  });

  it('rejects unknown fields and empty categories', () => {
    expect(
      importMenuDraftSchema.safeParse({
        categories: [{ name: 'Tacos', products: [], extra: true }],
      }).success,
    ).toBe(false);
  });
});

describe('toImportIssues', () => {
  const draft = (products: unknown[], name = 'Bebidas') => ({
    categories: [
      { existingCategoryId: null, name: 'Tacos', products: [{ name: 'Pastor', price: 25 }] },
      { existingCategoryId: null, name, products },
    ],
  });

  it('points at the product and field that failed, without server details', () => {
    const parsed = importMenuDraftSchema.safeParse(
      draft([
        { name: 'Jamaica', price: 25 },
        { name: 'x'.repeat(81), price: 30.123 },
      ]),
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(toImportIssues(parsed.error.issues)).toEqual([
      { categoryIndex: 1, productIndex: 1, field: 'name', reason: 'too_long' },
      { categoryIndex: 1, productIndex: 1, field: 'price', reason: 'invalid_price' },
    ]);
  });

  it('reports category-level problems', () => {
    const parsed = importMenuDraftSchema.safeParse(draft([], ''));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(toImportIssues(parsed.error.issues)).toEqual([
      { categoryIndex: 1, productIndex: null, field: 'category', reason: 'required' },
      { categoryIndex: 1, productIndex: null, field: 'products', reason: 'required' },
    ]);
  });

  it('falls back to the general error when the body itself is malformed', () => {
    const parsed = importMenuDraftSchema.safeParse({ categories: 'nope' });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(toImportIssues(parsed.error.issues)).toBeNull();
  });
});

describe('importMenuDraftSchema ingredients', () => {
  const categories = [
    { name: 'Tacos', products: [{ name: 'Pastor', description: null, price: 25 }] },
  ];

  it('accepts a body without ingredients from an older panel', () => {
    const parsed = importMenuDraftSchema.safeParse({ categories });
    expect(parsed.success && parsed.data.ingredients).toEqual([]);
  });

  it('accepts ingredients with a known unit and rejects anything else', () => {
    expect(
      importMenuDraftSchema.safeParse({
        categories,
        ingredients: [{ name: ' Cebolla ', unit: 'G' }],
      }),
    ).toMatchObject({ success: true, data: { ingredients: [{ name: 'Cebolla', unit: 'G' }] } });
    expect(
      importMenuDraftSchema.safeParse({ categories, ingredients: [{ name: 'Leche', unit: 'L' }] })
        .success,
    ).toBe(false);
  });
});

describe('recipeIssueIndex', () => {
  it('says which recipe failed when every problem is in one recipe', () => {
    const parsed = importMenuDraftSchema.safeParse({
      categories: [{ name: 'Tacos', products: [{ name: 'Pastor', price: 25 }] }],
      recipes: [
        {
          name: 'Base',
          lines: [{ ingredient: 'Cebolla', quantity: 15 }],
          products: [{ categoryIndex: 0, productIndex: 0 }],
        },
        {
          name: 'Otra',
          lines: [{ ingredient: 'Cilantro', quantity: 0 }],
          products: [{ categoryIndex: 0, productIndex: 0 }],
        },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(recipeIssueIndex(parsed.error.issues)).toBe(1);
  });
});

describe('product ingredients in the import body', () => {
  it('points to the product when one of its quantities is not valid', () => {
    const parsed = importMenuDraftSchema.safeParse({
      categories: [
        {
          name: 'Tacos',
          products: [
            { name: 'Pastor', price: 25 },
            { name: 'Gringa', price: 38, ingredients: [{ ingredient: 'Queso', quantity: -1 }] },
          ],
        },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(toImportIssues(parsed.error.issues)).toEqual([
        { categoryIndex: 0, productIndex: 1, field: 'ingredients', reason: 'invalid_quantity' },
      ]);
  });
});

describe('importMenuDraftSchema extras', () => {
  const categories = [{ name: 'Tacos', products: [{ name: 'Pastor', price: 25 }] }];
  const option = { name: 'Queso', price: 15, minSelections: 0, maxSelections: 3 };

  it('accepts extra groups with whole prices and selection limits', () => {
    const parsed = importMenuDraftSchema.parse({
      categories,
      extraGroups: [
        { name: 'Extras', options: [option], products: [{ categoryIndex: 0, productIndex: 0 }] },
      ],
    });
    expect(parsed.extraGroups[0]).toEqual({
      name: 'Extras',
      existingGroupId: null,
      options: [option],
      products: [{ categoryIndex: 0, productIndex: 0 }],
    });
    expect(importMenuDraftSchema.parse({ categories }).extraGroups).toEqual([]);
  });

  it('rejects invalid extras and points at the group', () => {
    for (const invalid of [
      { ...option, price: 15.5 },
      { ...option, price: 20_000 },
      { ...option, minSelections: 4, maxSelections: 2 },
      { ...option, maxSelections: 0 },
      { ...option, name: 'x'.repeat(41) },
    ]) {
      const result = importMenuDraftSchema.safeParse({
        categories,
        extraGroups: [
          { name: 'Salsas', options: [option], products: [] },
          { name: 'Extras', options: [invalid], products: [] },
        ],
      });
      expect(result.success).toBe(false);
      if (!result.success) expect(extraGroupIssueIndex(result.error.issues)).toBe(1);
    }
  });
});
