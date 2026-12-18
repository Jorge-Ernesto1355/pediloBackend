import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PrismaMenuImportRepository } from './PrismaMenuImportRepository.js';

const scope = { ownerUserId: 'user-1', businessId: 'business-1', menuId: 'menu-1' };

function fakePrisma(existingIngredients: string[]) {
  const transaction = {
    category: {
      findMany: vi.fn().mockResolvedValue([{ id: 'category-1', name: 'Tacos', sortOrder: 0 }]),
      create: vi.fn(),
    },
    product: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    ingredient: {
      findMany: vi.fn().mockResolvedValue(
        existingIngredients.map((name, index) => ({
          id: `ingredient-${index}`,
          name,
          // El segundo ingrediente del inventario está archivado.
          archivedAt: index === 1 ? new Date('2026-11-01') : null,
        })),
      ),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: vi.fn((work: (tx: typeof transaction) => unknown) => work(transaction)),
  } as unknown as PrismaClient;
  return { prisma, transaction };
}

describe('PrismaMenuImportRepository ingredients', () => {
  it('creates only the ingredients the inventory does not have, without failing', async () => {
    const { prisma, transaction } = fakePrisma(['Cebolla', 'Queso Manchego']);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      [
        {
          existingCategoryId: 'category-1',
          name: 'Tacos',
          products: [{ name: 'Gringa', description: null, price: 38 }],
        },
      ],
      [
        { name: 'cebolla', unit: 'G' },
        { name: 'Queso manchégo', unit: 'G' },
        { name: 'Tortilla de harina', unit: 'UNIT' },
        { name: 'Tortilla de Harina', unit: 'UNIT' },
      ],
    );

    expect(transaction.ingredient.createMany).toHaveBeenCalledWith({
      data: [{ businessId: 'business-1', name: 'Tortilla de harina', unit: 'UNIT' }],
      skipDuplicates: true,
    });
    expect(result.ingredients).toEqual({
      created: ['Tortilla de harina'],
      existing: ['Cebolla', 'Queso Manchego'],
    });
    // "Queso Manchego" estaba archivado: vuelve al inventario en vez de quedarse oculto.
    expect(transaction.ingredient.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ingredient-1'] }, businessId: 'business-1' },
      data: { archivedAt: null },
    });
  });

  it('does not touch the inventory when no ingredient is sent', async () => {
    const { prisma, transaction } = fakePrisma([]);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(scope, [], []);
    expect(transaction.ingredient.findMany).not.toHaveBeenCalled();
    expect(result.ingredients).toEqual({ created: [], existing: [] });
  });
});

describe('PrismaMenuImportRepository recipes', () => {
  function recipePrisma() {
    const transaction = {
      category: {
        findMany: vi.fn().mockResolvedValue([{ id: 'category-1', name: 'Tacos', sortOrder: 0 }]),
        create: vi.fn(),
      },
      product: {
        // Primero se leen los que ya había ("Suadero"); después, todos con su id.
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ name: 'Suadero', sortOrder: 0 }])
          .mockResolvedValueOnce([
            { id: 'p-suadero', name: 'Suadero' },
            { id: 'p-pastor', name: 'Pastor' },
          ]),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      ingredient: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'i-cebolla', name: 'Cebolla', archivedAt: null }])
          .mockResolvedValueOnce([
            { id: 'i-cebolla', name: 'Cebolla' },
            { id: 'i-cilantro', name: 'Cilantro' },
          ]),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        updateMany: vi.fn(),
      },
      recipeTemplate: {
        findMany: vi.fn().mockResolvedValue([{ id: 't-old', name: 'Base de Tacos' }]),
        create: vi.fn().mockResolvedValue({ id: 't-new' }),
      },
      recipeItem: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
      productRecipeTemplate: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = {
      $transaction: vi.fn((work: (tx: typeof transaction) => unknown) => work(transaction)),
    } as unknown as PrismaClient;
    return { prisma, transaction };
  }

  const categories = [
    {
      existingCategoryId: 'category-1',
      name: 'Tacos',
      products: [
        { name: 'Pastor', description: null, price: 25 },
        { name: 'Suadero', description: null, price: 25 },
      ],
    },
  ];
  const bothTacos = [
    { categoryIndex: 0, productIndex: 0 },
    { categoryIndex: 0, productIndex: 1 },
  ];

  it('creates the recipe with its quantities and assigns it, also to products that already existed', async () => {
    const { prisma, transaction } = recipePrisma();
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [
        { name: 'Cebolla', unit: 'G' },
        { name: 'Cilantro', unit: 'G' },
      ],
      [
        {
          name: 'base de tacos',
          existingTemplateId: null,
          lines: [
            { ingredient: 'cebolla', quantity: 15 },
            { ingredient: 'Cilantro', quantity: 5 },
          ],
          products: bothTacos,
        },
      ],
    );

    // "Base de Tacos" ya existe con otros ingredientes: se numera en vez de fallar.
    expect(transaction.recipeTemplate.create).toHaveBeenCalledWith({
      data: { businessId: 'business-1', name: 'base de tacos 2' },
      select: { id: true },
    });
    expect(transaction.recipeItem.createMany).toHaveBeenCalledWith({
      data: [
        {
          businessId: 'business-1',
          ingredientId: 'i-cebolla',
          quantity: 15,
          recipeTemplateId: 't-new',
        },
        {
          businessId: 'business-1',
          ingredientId: 'i-cilantro',
          quantity: 5,
          recipeTemplateId: 't-new',
        },
      ],
    });
    expect(transaction.productRecipeTemplate.createMany).toHaveBeenCalledWith({
      data: [
        { productId: 'p-pastor', templateId: 't-new' },
        { productId: 'p-suadero', templateId: 't-new' },
      ],
      skipDuplicates: true,
    });
    expect(result.recipes).toEqual([
      { name: 'base de tacos 2', status: 'created', products: ['Pastor', 'Suadero'] },
    ]);
  });

  it('assigns an existing recipe without changing it', async () => {
    const { prisma, transaction } = recipePrisma();
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [],
      [{ name: 'Base de Tacos', existingTemplateId: 't-old', lines: [], products: bothTacos }],
    );
    expect(transaction.recipeTemplate.create).not.toHaveBeenCalled();
    expect(transaction.recipeItem.createMany).not.toHaveBeenCalled();
    expect(result.recipes).toEqual([
      { name: 'Base de Tacos', status: 'existing', products: ['Pastor', 'Suadero'] },
    ]);
  });

  it('rejects a recipe that uses an ingredient that does not exist', async () => {
    const { prisma } = recipePrisma();
    await expect(
      new PrismaMenuImportRepository(prisma).importCategories(
        scope,
        categories,
        [],
        [
          {
            name: 'Base',
            existingTemplateId: null,
            lines: [{ ingredient: 'Mole', quantity: 10 }],
            products: bothTacos,
          },
        ],
      ),
    ).rejects.toMatchObject({ code: 'MENU_IMPORT_RECIPE_INVALID', details: { recipeIndex: 0 } });
  });
});

describe('PrismaMenuImportRepository product ingredients', () => {
  function productPrisma() {
    const transaction = {
      category: {
        findMany: vi.fn().mockResolvedValue([{ id: 'category-1', name: 'Tacos', sortOrder: 0 }]),
        create: vi.fn(),
      },
      product: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'p-gringa', name: 'Gringa de pastor' }]),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      ingredient: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { id: 'i-queso', name: 'Queso' },
            { id: 'i-tortilla', name: 'Tortilla de harina' },
          ]),
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
        updateMany: vi.fn(),
      },
      recipeItem: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = {
      $transaction: vi.fn((work: (tx: typeof transaction) => unknown) => work(transaction)),
    } as unknown as PrismaClient;
    return { prisma, transaction };
  }

  it('links each product to its own ingredients with their quantity', async () => {
    const { prisma, transaction } = productPrisma();
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      [
        {
          existingCategoryId: 'category-1',
          name: 'Tacos',
          products: [
            {
              name: 'Gringa de pastor',
              description: null,
              price: 38,
              ingredients: [
                { ingredient: 'queso', quantity: 40 },
                { ingredient: 'Tortilla de harina', quantity: 1 },
              ],
            },
          ],
        },
      ],
      [
        { name: 'Queso', unit: 'G' },
        { name: 'Tortilla de harina', unit: 'UNIT' },
      ],
      [],
    );

    // El producto se crea sin el campo de ingredientes; la receta va aparte.
    expect(transaction.product.createMany.mock.calls[0]?.[0].data[0]).not.toHaveProperty(
      'ingredients',
    );
    expect(transaction.recipeItem.createMany).toHaveBeenCalledWith({
      data: [
        { businessId: 'business-1', ingredientId: 'i-queso', quantity: 40, productId: 'p-gringa' },
        {
          businessId: 'business-1',
          ingredientId: 'i-tortilla',
          quantity: 1,
          productId: 'p-gringa',
        },
      ],
      skipDuplicates: true,
    });
    expect(result.productRecipes).toEqual([
      { product: 'Gringa de pastor', ingredients: ['Queso', 'Tortilla de harina'] },
    ]);
  });

  it('says which product failed when one of its ingredients does not exist', async () => {
    const { prisma } = productPrisma();
    await expect(
      new PrismaMenuImportRepository(prisma).importCategories(
        scope,
        [
          {
            existingCategoryId: 'category-1',
            name: 'Tacos',
            products: [
              {
                name: 'Gringa de pastor',
                description: null,
                price: 38,
                ingredients: [{ ingredient: 'Mole', quantity: 10 }],
              },
            ],
          },
        ],
        [],
        [],
      ),
    ).rejects.toMatchObject({
      code: 'MENU_IMPORT_INVALID_ITEMS',
      details: {
        issues: [{ categoryIndex: 0, productIndex: 0, field: 'ingredients', reason: 'not_found' }],
      },
    });
  });
});

describe('PrismaMenuImportRepository extras', () => {
  function withExtras(existingGroups: Array<{ id: string; name: string; options: string[] }>) {
    const { prisma, transaction } = fakePrisma([]);
    const extended = Object.assign(transaction, {
      globalOptionGroup: {
        findMany: vi.fn().mockResolvedValue(
          existingGroups.map((group, index) => ({
            id: group.id,
            name: group.name,
            sortOrder: index,
            options: group.options.map((name, sortOrder) => ({ name, sortOrder })),
          })),
        ),
        create: vi.fn().mockResolvedValue({ id: 'group-new' }),
        update: vi.fn().mockResolvedValue({ id: 'group' }),
      },
      globalOption: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      productGlobalOptionGroup: {
        count: vi.fn().mockResolvedValue(0),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    });
    // Los productos guardados de la categoría, para resolver las posiciones enviadas.
    transaction.product.findMany.mockResolvedValue([{ id: 'product-1', name: 'Pastor' }]);
    return { prisma, transaction: extended };
  }
  const categories = [
    {
      existingCategoryId: 'category-1',
      name: 'Tacos',
      products: [{ name: 'Pastor', description: null, price: 25 }],
    },
  ];
  const queso = { name: 'Queso', price: 15, minSelections: 0, maxSelections: 3 };
  const tocino = { name: 'Tocino', price: 20, minSelections: 0, maxSelections: 1 };

  it('creates a global group with its options and assigns it to the products', async () => {
    const { prisma, transaction } = withExtras([]);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [],
      [],
      [
        {
          name: 'Extras',
          existingGroupId: null,
          options: [queso, tocino],
          products: [{ categoryIndex: 0, productIndex: 0 }],
        },
      ],
    );

    expect(transaction.globalOptionGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        businessId: 'business-1',
        name: 'Extras',
        isRequired: false,
        minSelections: 0,
        maxSelections: 4,
        options: {
          create: [
            { ...queso, isAvailable: true, sortOrder: 0 },
            { ...tocino, isAvailable: true, sortOrder: 1 },
          ],
        },
      }),
      select: { id: true },
    });
    expect(transaction.productGlobalOptionGroup.createMany).toHaveBeenCalledWith({
      data: [{ productId: 'product-1', groupId: 'group-new', sortOrder: 0 }],
      skipDuplicates: true,
    });
    expect(result.extraGroups).toEqual([
      { name: 'Extras', status: 'created', options: ['Queso', 'Tocino'], products: ['Pastor'] },
    ]);
  });

  it('adds only the missing options to a group with the same name', async () => {
    const { prisma, transaction } = withExtras([
      { id: 'group-1', name: 'Extras', options: ['queso'] },
    ]);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [],
      [],
      [{ name: 'EXTRAS', existingGroupId: null, options: [queso, tocino], products: [] }],
    );

    expect(transaction.globalOptionGroup.create).not.toHaveBeenCalled();
    expect(transaction.globalOption.createMany).toHaveBeenCalledWith({
      data: [{ groupId: 'group-1', ...tocino, isAvailable: true, sortOrder: 1 }],
    });
    expect(result.extraGroups).toEqual([
      { name: 'Extras', status: 'existing', options: ['Tocino'], products: [] },
    ]);
  });

  it('fails instead of going over the global group limit', async () => {
    const { prisma } = withExtras(
      Array.from({ length: 10 }, (_, index) => ({
        id: `g${index}`,
        name: `Grupo ${index}`,
        options: [],
      })),
    );
    await expect(
      new PrismaMenuImportRepository(prisma).importCategories(
        scope,
        categories,
        [],
        [],
        [{ name: 'Extras', existingGroupId: null, options: [queso], products: [] }],
      ),
    ).rejects.toMatchObject({ code: 'MENU_IMPORT_EXTRA_GROUPS_LIMIT' });
  });

  it('fails when a product position was not sent', async () => {
    const { prisma } = withExtras([]);
    await expect(
      new PrismaMenuImportRepository(prisma).importCategories(
        scope,
        categories,
        [],
        [],
        [
          {
            name: 'Extras',
            existingGroupId: null,
            options: [queso],
            products: [{ categoryIndex: 3, productIndex: 0 }],
          },
        ],
      ),
    ).rejects.toMatchObject({
      code: 'MENU_IMPORT_EXTRA_GROUP_INVALID',
      details: { extraGroupIndex: 0 },
    });
  });
});

describe('PrismaMenuImportRepository combos', () => {
  function withCombos(existingNames: string[] = []) {
    const { prisma, transaction } = fakePrisma([]);
    const extended = Object.assign(transaction, {
      comboIncludedProduct: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
      comboOptionGroup: { create: vi.fn().mockResolvedValue({ id: 'group-1' }) },
    });
    const saved = [
      { id: 'combo-1', name: 'Combo 1' },
      { id: 'burger', name: 'Hamburguesa' },
      { id: 'fries', name: 'Papas' },
    ];
    transaction.product.findMany
      // Productos que ya tenía la categoría.
      .mockResolvedValueOnce(existingNames.map((name, sortOrder) => ({ name, sortOrder })))
      // Productos guardados de la categoría, para resolver posiciones.
      .mockResolvedValueOnce(saved)
      // Cuáles de los incluidos son productos normales.
      .mockResolvedValueOnce([{ id: 'burger' }, { id: 'fries' }]);
    return { prisma, transaction: extended };
  }
  const categories = [
    {
      existingCategoryId: 'category-1',
      name: 'Tacos',
      products: [
        { name: 'Combo 1', description: null, price: 120 },
        { name: 'Hamburguesa', description: null, price: 80 },
        { name: 'Papas', description: null, price: 40 },
      ],
    },
  ];
  const combo = {
    product: { categoryIndex: 0, productIndex: 0 },
    items: [
      { product: { categoryIndex: 0, productIndex: 1 }, quantity: 2 },
      { product: { categoryIndex: 0, productIndex: 2 }, quantity: 1 },
    ],
  };

  it('creates the combo product as a combo and links what it includes', async () => {
    const { prisma, transaction } = withCombos();
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [],
      [],
      [],
      [combo],
    );

    const rows = transaction.product.createMany.mock.calls[0]?.[0]?.data;
    expect(rows[0]).toEqual(expect.objectContaining({ name: 'Combo 1', type: 'COMBO' }));
    expect(rows[1]).not.toHaveProperty('type');
    expect(transaction.comboIncludedProduct.createMany).toHaveBeenCalledWith({
      data: [
        {
          businessId: 'business-1',
          comboProductId: 'combo-1',
          productId: 'burger',
          quantity: 2,
          sortOrder: 0,
        },
        {
          businessId: 'business-1',
          comboProductId: 'combo-1',
          productId: 'fries',
          quantity: 1,
          sortOrder: 1,
        },
      ],
    });
    expect(transaction.comboOptionGroup.create).not.toHaveBeenCalled();
    expect(result.combos).toEqual([
      { name: 'Combo 1', status: 'created', products: ['2× Hamburguesa', 'Papas'], options: [] },
    ]);
  });

  it('creates the option groups the customer chooses from', async () => {
    const { prisma, transaction } = withCombos();
    transaction.product.findMany.mockReset();
    const saved = [
      { id: 'combo-1', name: 'Combo 1' },
      { id: 'burger', name: 'Hamburguesa' },
      { id: 'fries', name: 'Papas' },
      { id: 'wedges', name: 'Papas gajo' },
    ];
    transaction.product.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce([{ id: 'burger' }, { id: 'fries' }, { id: 'wedges' }]);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      [
        {
          ...categories[0]!,
          products: [
            ...categories[0]!.products,
            { name: 'Papas gajo', description: null, price: 45 },
          ],
        },
      ],
      [],
      [],
      [],
      [
        {
          product: { categoryIndex: 0, productIndex: 0 },
          items: [{ product: { categoryIndex: 0, productIndex: 1 }, quantity: 1 }],
          optionGroups: [
            {
              name: 'Papas',
              products: [
                { categoryIndex: 0, productIndex: 2 },
                { categoryIndex: 0, productIndex: 3 },
              ],
            },
          ],
        },
      ],
    );

    expect(transaction.comboOptionGroup.create).toHaveBeenCalledWith({
      data: {
        businessId: 'business-1',
        comboProductId: 'combo-1',
        name: 'Papas',
        minSelections: 1,
        maxSelections: 1,
        sortOrder: 0,
        products: {
          create: [
            { productId: 'fries', sortOrder: 0 },
            { productId: 'wedges', sortOrder: 1 },
          ],
        },
      },
    });
    expect(result.combos[0]?.options).toEqual(['Papas: Papas o Papas gajo']);
  });

  it('leaves a combo that already existed untouched', async () => {
    const { prisma, transaction } = withCombos(['Combo 1']);
    const result = await new PrismaMenuImportRepository(prisma).importCategories(
      scope,
      categories,
      [],
      [],
      [],
      [combo],
    );

    expect(transaction.comboIncludedProduct.createMany).not.toHaveBeenCalled();
    expect(result.combos[0]?.status).toBe('existing');
  });

  it('fails when a combo includes something that is not a regular product', async () => {
    const { prisma, transaction } = withCombos();
    transaction.product.findMany.mockReset();
    transaction.product.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'combo-1', name: 'Combo 1' },
        { id: 'burger', name: 'Hamburguesa' },
        { id: 'fries', name: 'Papas' },
      ])
      .mockResolvedValueOnce([{ id: 'burger' }]);
    await expect(
      new PrismaMenuImportRepository(prisma).importCategories(
        scope,
        categories,
        [],
        [],
        [],
        [combo],
      ),
    ).rejects.toMatchObject({ code: 'MENU_IMPORT_COMBO_INVALID', details: { comboIndex: 0 } });
  });
});
