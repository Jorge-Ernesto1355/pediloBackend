import { describe, expect, it } from 'vitest';
import { buildExtraGroups, EXTRA_GROUP_LIMITS, normalizeExtraPrice } from './ExtraGroups.js';
import { buildMenuDraft } from './MenuDraft.js';

const categories = [{ name: 'Tacos' }, { name: 'Hamburguesas' }];

describe('buildExtraGroups', () => {
  it('cleans names and prices, joins repeated groups and maps categories', () => {
    const groups = buildExtraGroups(
      [
        {
          name: 'SALSAS EXTRA',
          appliesTo: ['tacos', 'Postres', null],
          options: [
            { name: ' salsa  verde ', price: 10 },
            { name: 'Habanero', price: null },
          ],
        },
        {
          name: 'Salsas extra',
          appliesTo: ['Hamburguesas'],
          options: [
            { name: 'Salsa verde', price: 12 },
            { name: 'Habanero', price: 15 },
            { name: 'Chipotle', price: 0 },
          ],
        },
      ],
      categories,
    );

    expect(groups).toEqual([
      {
        name: 'Salsas extra',
        existingGroupId: null,
        existingOptions: [],
        categories: [0, 1],
        options: [
          { name: 'Salsa verde', price: 10 },
          // El precio que faltaba se completa con la segunda lectura.
          { name: 'Habanero', price: 15 },
          { name: 'Chipotle', price: 0 },
        ],
      },
    ]);
  });

  it('reuses an existing global group and skips the options it already has', () => {
    const [group] = buildExtraGroups(
      [
        {
          name: 'extras',
          appliesTo: [],
          options: [
            { name: 'queso', price: 15 },
            { name: 'Tocino', price: 20 },
          ],
        },
      ],
      categories,
      [{ id: 'group-1', name: 'Extras', optionNames: ['Queso'] }],
    );

    expect(group).toMatchObject({
      name: 'Extras',
      existingGroupId: 'group-1',
      existingOptions: ['Queso'],
      options: [{ name: 'Tocino', price: 20 }],
    });
  });

  it('keeps an existing group the menu repeats even without new extras', () => {
    const groups = buildExtraGroups(
      [{ name: 'Extras', appliesTo: ['Tacos'], options: [{ name: 'Queso', price: 15 }] }],
      categories,
      [{ id: 'group-1', name: 'Extras', optionNames: ['Queso'] }],
    );
    expect(groups).toEqual([
      {
        name: 'Extras',
        existingGroupId: 'group-1',
        existingOptions: ['Queso'],
        categories: [0],
        options: [],
      },
    ]);
  });

  it('drops groups without options, names the unnamed ones and caps options per group', () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ name: `Opción ${index}`, price: 5 }));
    const groups = buildExtraGroups(
      [
        { name: 'Vacío', appliesTo: [], options: [] },
        { name: null, appliesTo: null, options: many },
      ],
      categories,
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]?.name).toBe('Extras');
    expect(groups[0]?.options).toHaveLength(EXTRA_GROUP_LIMITS.maxOptionsPerGroup);
  });

  it('keeps free extras and rejects invalid prices', () => {
    expect(normalizeExtraPrice(0)).toBe(0);
    expect(normalizeExtraPrice(15.456)).toBe(15.46);
    expect(normalizeExtraPrice(-1)).toBeNull();
    expect(normalizeExtraPrice(20_000)).toBeNull();
    expect(normalizeExtraPrice(null)).toBeNull();
  });
});

describe('buildMenuDraft extras', () => {
  it('returns the extras next to the products', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [
        {
          name: 'Tacos',
          products: [{ name: 'Pastor', description: null, price: 25 }],
        },
      ],
      extras: [{ name: 'Extras', appliesTo: ['Tacos'], options: [{ name: 'Queso', price: 15 }] }],
    });

    expect(draft.extraGroups).toEqual([
      {
        name: 'Extras',
        existingGroupId: null,
        existingOptions: [],
        categories: [0],
        options: [{ name: 'Queso', price: 15 }],
      },
    ]);
  });

  it('has no extras when an older reading does not send them', () => {
    const draft = buildMenuDraft({
      isMenu: true,
      categories: [{ name: 'Tacos', products: [{ name: 'Pastor', description: null, price: 25 }] }],
    });
    expect(draft.extraGroups).toEqual([]);
  });
});
