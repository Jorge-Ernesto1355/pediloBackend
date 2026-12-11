import { describe, expect, it } from 'vitest';
import { buildMenuDraft, cleanText, MENU_IMPORT_LIMITS, normalizePrice } from './MenuDraft.js';

describe('buildMenuDraft', () => {
  it('cleans names, keeps valid prices and leaves unreadable prices empty', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: '  TACOS  ',
          products: [
            { name: 'TACO DE PASTOR', description: ' Con piña ', price: 25, variants: [] },
            { name: 'Suadero', description: null, price: null, variants: [] },
            { name: '   ', description: null, price: 10, variants: [] },
          ],
        },
      ],
    });

    expect(draft.categories).toEqual([
      {
        name: 'Tacos',
        existingCategoryId: null,
        products: [
          { name: 'Taco de pastor', description: 'Con piña', price: 25, ingredients: [] },
          { name: 'Suadero', description: null, price: null, ingredients: [] },
        ],
      },
    ]);
    expect(draft.warnings).toEqual(['MISSING_PRICES']);
  });

  it('turns sizes into one product per size', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Bebidas',
          products: [
            {
              name: 'Agua fresca',
              description: null,
              price: null,
              variants: [
                { label: 'Chica', price: 25 },
                { label: 'Grande', price: 40 },
              ],
            },
            {
              name: 'Café',
              description: null,
              price: null,
              variants: [{ label: null, price: 30 }],
            },
          ],
        },
      ],
    });

    expect(draft.categories[0]?.products).toEqual([
      { name: 'Agua fresca (Chica)', description: null, price: 25, ingredients: [] },
      { name: 'Agua fresca (Grande)', description: null, price: 40, ingredients: [] },
      { name: 'Café', description: null, price: 30, ingredients: [] },
    ]);
  });

  it('merges repeated categories and products read from overlapping photos', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        { name: 'Postres', products: [{ name: 'Flan', description: null, price: null }] },
        { name: 'postres', products: [{ name: 'FLAN', description: 'Napolitano', price: 45 }] },
      ],
    });

    expect(draft.categories).toHaveLength(1);
    expect(draft.categories[0]?.products).toEqual([
      { name: 'Flan', description: 'Napolitano', price: 45, ingredients: [] },
    ]);
    expect(draft.warnings).toEqual([]);
  });

  it('matches categories that already exist in the menu, ignoring accents and case', () => {
    const draft = buildMenuDraft(
      {
        isMenu: true,
        categories: [
          { name: 'BEBIDAS', products: [{ name: 'Jamaica', description: null, price: 30 }] },
        ],
      },
      [{ id: 'category-1', name: 'Bébidas' }],
    );

    expect(draft.categories[0]).toMatchObject({
      name: 'Bébidas',
      existingCategoryId: 'category-1',
    });
  });

  it('puts products without a heading in "Otros" and drops empty categories', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        { name: null, products: [{ name: 'Torta', description: null, price: 60 }] },
        { name: 'Vacía', products: [] },
      ],
    });

    expect(draft.categories.map((category) => category.name)).toEqual(['Otros']);
  });

  it('caps the draft at the product limit and warns about it', () => {
    const products = Array.from({ length: MENU_IMPORT_LIMITS.maxProducts + 5 }, (_, index) => ({
      name: `Producto ${index}`,
      description: null,
      price: 10,
    }));
    const draft = buildMenuDraft({ isMenu: true, categories: [{ name: 'Todo', products }] });

    expect(draft.categories[0]?.products).toHaveLength(MENU_IMPORT_LIMITS.maxProducts);
    expect(draft.warnings).toContain('TRUNCATED');
  });
});

describe('normalizePrice', () => {
  it('rounds to cents and rejects zero, negative and out-of-range values', () => {
    expect(normalizePrice(45.499)).toBe(45.5);
    expect(normalizePrice(0)).toBeNull();
    expect(normalizePrice(-3)).toBeNull();
    expect(normalizePrice(Number.NaN)).toBeNull();
    expect(normalizePrice(MENU_IMPORT_LIMITS.maxPrice + 1)).toBeNull();
    expect(normalizePrice(null)).toBeNull();
  });
});

describe('cleanText', () => {
  it('shortens long text without exceeding the limit', () => {
    const value = cleanText('Hamburguesa doble con tocino queso cheddar y papas', 20);
    expect(value).toBe('Hamburguesa doble…');
    expect(value!.length).toBeLessThanOrEqual(20);
  });

  it('keeps short uppercase words such as abbreviations', () => {
    expect(cleanText('BBQ', 20)).toBe('BBQ');
  });

  it('separates ingredients, merges them across products and keeps sizes sharing them', () => {
    const draft = buildMenuDraft(
      {
        isMenu: true,
        categories: [
          {
            name: 'Tacos',
            products: [
              {
                name: 'Gringa',
                description: 'Gratinada con queso manchego',
                price: 38,
                ingredients: [
                  { name: 'queso manchego', unit: 'G' },
                  { name: 'QUESO MANCHEGO', unit: 'G' },
                  { name: '  ', unit: 'G' },
                ],
              },
              {
                name: 'Alambre',
                description: null,
                price: null,
                variants: [
                  { label: 'Chico', price: 80 },
                  { label: 'Grande', price: 120 },
                ],
                ingredients: [
                  { name: 'Queso Manchego', unit: 'ML' },
                  { name: 'Leche', unit: 'ml' },
                  { name: 'Tortilla', unit: 'piezas' },
                ],
              },
            ],
          },
        ],
      },
      [],
      [{ id: 'ing-1', name: 'Tortíllas', unit: 'UNIT' }],
    );

    expect(draft.ingredients).toEqual([
      { name: 'Queso manchego', unit: 'G', existingIngredientId: null },
      { name: 'Leche', unit: 'ML', existingIngredientId: null },
      // "piezas" no es una unidad válida: queda en gramos para corregirla en la revisión.
      // "Tortíllas" (plural) es otro nombre: no se toma como el mismo ingrediente.
      { name: 'Tortilla', unit: 'G', existingIngredientId: null },
    ]);
    const products = draft.categories[0]?.products ?? [];
    expect(products.map((product) => product.ingredients)).toEqual([
      ['Queso manchego'],
      ['Queso manchego', 'Leche', 'Tortilla'],
      ['Queso manchego', 'Leche', 'Tortilla'],
    ]);
  });

  it('reuses the name and unit of an ingredient already in the inventory', () => {
    const draft = buildMenuDraft(
      {
        isMenu: true,
        categories: [
          {
            name: 'Tacos',
            products: [
              {
                name: 'Pastor',
                description: 'Con cebolla',
                price: 25,
                ingredients: [{ name: 'cébolla', unit: 'UNIT' }],
              },
            ],
          },
        ],
      },
      [],
      [{ id: 'ing-1', name: 'Cebolla', unit: 'G' }],
    );

    expect(draft.ingredients).toEqual([
      { name: 'Cebolla', unit: 'G', existingIngredientId: 'ing-1' },
    ]);
    expect(draft.categories[0]?.products[0]?.ingredients).toEqual(['Cebolla']);
  });
});
