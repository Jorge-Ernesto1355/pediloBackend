import { describe, expect, it } from 'vitest';
import { buildMenuDraft, type RawMenuProduct } from './MenuDraft.js';

const product = (name: string, price: number, extra: Partial<RawMenuProduct> = {}) => ({
  name,
  description: null,
  price,
  variants: [],
  ...extra,
});

describe('combos in the menu draft', () => {
  it('links each combo item to the product with the same or a similar name', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Tacos',
          products: [product('Taco al pastor', 25), product('Papas a la francesa', 45)],
        },
        { name: 'Bebidas', products: [product('Refresco', 30), product('Agua fresca', 28)] },
        {
          name: 'COMBOS',
          products: [
            product('Combo 1', 120, {
              description: '3 tacos al pastor + papas + refresco',
              isCombo: true,
              comboItems: [
                { name: 'Tacos al pastor', quantity: 3 },
                { name: 'papas', quantity: 1 },
                { name: 'Refresco', quantity: null },
                { name: 'Postre del día', quantity: 1 },
              ],
              ingredients: [{ name: 'Tortilla', unit: 'UNIT' }],
            }),
          ],
        },
      ],
    });

    expect(draft.combos).toEqual([
      {
        product: { categoryIndex: 2, productIndex: 0 },
        items: [
          { name: 'Tacos al pastor', quantity: 3, product: { categoryIndex: 0, productIndex: 0 } },
          { name: 'papas', quantity: 1, product: { categoryIndex: 0, productIndex: 1 } },
          { name: 'Refresco', quantity: 1, product: { categoryIndex: 1, productIndex: 0 } },
          // No se vende solo: el dueño elige un producto o lo quita.
          { name: 'Postre del día', quantity: 1, product: null },
        ],
        optionGroups: [],
      },
    ]);
    // Un combo se arma con productos: no lleva ingredientes propios.
    expect(draft.categories[2]?.products[0]?.ingredients).toEqual([]);
  });

  it('never makes a combo include itself or another combo, and merges repeated items', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Paquetes',
          products: [
            product('Paquete familiar', 300, {
              isCombo: true,
              comboItems: [
                { name: 'Paquete familiar', quantity: 1 },
                { name: 'Paquete pareja', quantity: 1 },
                { name: 'Pollo', quantity: 1 },
                { name: 'Pollo', quantity: 1 },
              ],
            }),
            product('Paquete pareja', 180, {
              isCombo: true,
              comboItems: [{ name: 'Pollo', quantity: 1 }],
            }),
            product('Pollo', 150),
          ],
        },
      ],
    });

    expect(draft.combos[0]?.items).toEqual([
      { name: 'Paquete familiar', quantity: 1, product: null },
      { name: 'Paquete pareja', quantity: 1, product: null },
      { name: 'Pollo', quantity: 2, product: { categoryIndex: 0, productIndex: 2 } },
    ]);
    expect(draft.combos[1]?.items).toEqual([
      { name: 'Pollo', quantity: 1, product: { categoryIndex: 0, productIndex: 2 } },
    ]);
  });

  it('suggests one combo per size and ignores combos without items', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Combos',
          products: [
            product('Combo hamburguesa', 0, {
              price: null,
              variants: [
                { label: 'Chico', price: 99 },
                { label: 'Grande', price: 129 },
              ],
              isCombo: true,
              comboItems: [{ name: 'Hamburguesa', quantity: 1 }],
            }),
            product('Combo vacío', 50, { isCombo: true, comboItems: [] }),
            product('Hamburguesa', 80),
          ],
        },
      ],
    });

    expect(draft.combos.map((combo) => combo.product)).toEqual([
      { categoryIndex: 0, productIndex: 0 },
      { categoryIndex: 0, productIndex: 1 },
    ]);
    expect(draft.combos[1]?.items[0]?.product).toEqual({ categoryIndex: 0, productIndex: 3 });
  });

  it('turns what the customer chooses into option groups with the panel limits', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Hamburguesas',
          products: [
            product('Hamburguesa clásica', 90),
            product('Papas a la francesa', 40),
            product('Papas gajo', 45),
            product('Refresco', 30),
            product('Agua fresca', 28),
          ],
        },
        {
          name: 'Combos',
          products: [
            product('Combo burger', 150, {
              description: 'Hamburguesa + papas a la francesa o gajo + bebida',
              isCombo: true,
              comboItems: [
                { name: 'Hamburguesa clásica', quantity: 1 },
                // Lo que se elige no se repite como incluido.
                { name: 'Papas gajo', quantity: 1 },
              ],
              comboChoices: [
                { name: 'Papas', options: ['Papas a la francesa', 'gajo', 'Papas gajo'] },
                { name: '', options: ['Refresco', 'Agua fresca', 'Papas a la francesa'] },
                // Con una sola opción no hay nada que elegir.
                { name: 'Salsa', options: ['Salsa BBQ'] },
                ...Array.from({ length: 6 }, (_, index) => ({
                  name: `Extra ${index}`,
                  options: ['Uno', 'Dos'],
                })),
              ],
            }),
          ],
        },
      ],
    });

    const combo = draft.combos[0]!;
    expect(combo.items).toEqual([
      { name: 'Hamburguesa clásica', quantity: 1, product: { categoryIndex: 0, productIndex: 0 } },
    ]);
    expect(combo.optionGroups).toHaveLength(5);
    expect(combo.optionGroups[0]).toEqual({
      name: 'Papas',
      options: [
        { name: 'Papas a la francesa', product: { categoryIndex: 0, productIndex: 1 } },
        { name: 'gajo', product: { categoryIndex: 0, productIndex: 2 } },
        // Ya es otra opción del combo: el dueño decide.
        { name: 'Papas gajo', product: null },
      ],
    });
    expect(combo.optionGroups[1]).toEqual({
      name: 'Elige Refresco',
      options: [
        { name: 'Refresco', product: { categoryIndex: 0, productIndex: 3 } },
        { name: 'Agua fresca', product: { categoryIndex: 0, productIndex: 4 } },
        { name: 'Papas a la francesa', product: null },
      ],
    });
    expect(draft.categories[1]?.products[0]?.ingredients).toEqual([]);
  });
});
