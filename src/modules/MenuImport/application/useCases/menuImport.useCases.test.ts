import { describe, expect, it, vi } from 'vitest';
import { ScanMenuImages } from './ScanMenuImages.js';
import { ImportMenuDraft } from './ImportMenuDraft.js';
import {
  MenuImportAccessDeniedError,
  MenuImportNotConfiguredError,
  MenuImportNothingFoundError,
} from '../../domain/errors/MenuImportErrors.js';
import type { MenuImageReader } from '../ports/MenuImageReader.js';
import type { MenuImportRepository } from '../ports/MenuImportRepository.js';

const scope = { ownerUserId: 'user-1', businessId: 'business-1', menuId: 'menu-1' };
const image = { mimeType: 'image/png' as const, data: Buffer.from('png') };

function repository(overrides: Partial<MenuImportRepository> = {}): MenuImportRepository {
  return {
    assertMenuAccess: vi.fn().mockResolvedValue(undefined),
    listMenuCategories: vi.fn().mockResolvedValue([{ id: 'category-1', name: 'Tacos' }]),
    listRecipeTemplates: vi.fn().mockResolvedValue([]),
    listGlobalOptionGroups: vi.fn().mockResolvedValue([]),
    listIngredients: vi
      .fn()
      .mockResolvedValue([{ id: 'ingredient-1', name: 'Cebolla', unit: 'G' as const }]),
    importCategories: vi.fn().mockResolvedValue({
      createdCategories: 1,
      reusedCategories: 0,
      createdProducts: 2,
      skippedProducts: 0,
      categories: [],
      ingredients: { created: [], existing: [] },
      recipes: [],
    }),
    ...overrides,
  };
}

function reader(overrides: Partial<MenuImageReader> = {}): MenuImageReader {
  return {
    isConfigured: true,
    read: vi.fn().mockResolvedValue({
      isMenu: true,
      categories: [{ name: 'tacos', products: [{ name: 'Pastor', description: null, price: 25 }] }],
    }),
    ...overrides,
  };
}

describe('ScanMenuImages', () => {
  it('returns a draft linked to the categories that already exist', async () => {
    const draft = await new ScanMenuImages(repository(), reader()).execute(scope, [image]);

    expect(draft.categories).toEqual([
      {
        name: 'Tacos',
        existingCategoryId: 'category-1',
        products: [{ name: 'Pastor', description: null, price: 25, ingredients: [] }],
      },
    ]);
  });

  it('checks access before paying for a scan', async () => {
    const menuReader = reader();
    const repo = repository({
      assertMenuAccess: vi.fn().mockRejectedValue(new MenuImportAccessDeniedError()),
    });

    await expect(
      new ScanMenuImages(repo, menuReader).execute(scope, [image]),
    ).rejects.toBeInstanceOf(MenuImportAccessDeniedError);
    expect(menuReader.read).not.toHaveBeenCalled();
  });

  it('refuses to scan when no AI provider is configured', async () => {
    await expect(
      new ScanMenuImages(repository(), reader({ isConfigured: false })).execute(scope, [image]),
    ).rejects.toBeInstanceOf(MenuImportNotConfiguredError);
  });

  it('reports when the photos contain no products', async () => {
    const empty = reader({ read: vi.fn().mockResolvedValue({ isMenu: false, categories: [] }) });
    await expect(
      new ScanMenuImages(repository(), empty).execute(scope, [image]),
    ).rejects.toBeInstanceOf(MenuImportNothingFoundError);
  });
});

describe('ScanMenuImages ingredients', () => {
  it('detects ingredients and recognizes the ones already in the inventory', async () => {
    const repo = repository();
    const draft = await new ScanMenuImages(
      repo,
      reader({
        read: vi.fn().mockResolvedValue({
          isMenu: true,
          categories: [
            {
              name: 'Tacos',
              products: [
                {
                  name: 'Gringa',
                  description: 'Gratinada con queso, envuelta en tortilla de harina',
                  price: 38,
                  ingredients: [
                    { name: 'queso', unit: 'G' },
                    { name: 'Tortilla de harina', unit: 'UNIT' },
                    { name: 'cebolla', unit: 'G' },
                  ],
                },
              ],
            },
          ],
        }),
      }),
    ).execute(scope, [image]);

    expect(repo.listIngredients).toHaveBeenCalledWith('business-1');
    expect(draft.ingredients).toEqual([
      { name: 'Queso', unit: 'G', existingIngredientId: null },
      { name: 'Tortilla de harina', unit: 'UNIT', existingIngredientId: null },
      { name: 'Cebolla', unit: 'G', existingIngredientId: 'ingredient-1' },
    ]);
    expect(draft.categories[0]?.products[0]?.ingredients).toEqual([
      'Queso',
      'Tortilla de harina',
      'Cebolla',
    ]);
  });
});

describe('ImportMenuDraft', () => {
  it('checks access and saves the reviewed categories', async () => {
    const repo = repository();
    const categories = [
      {
        existingCategoryId: null,
        name: 'Bebidas',
        products: [{ name: 'Jamaica', description: null, price: 30 }],
      },
    ];

    const result = await new ImportMenuDraft(repo).execute(scope, categories);

    expect(repo.assertMenuAccess).toHaveBeenCalledWith(scope);
    expect(repo.importCategories).toHaveBeenCalledWith(scope, categories, [], [], [], []);
    expect(result.createdProducts).toBe(2);
  });
});
