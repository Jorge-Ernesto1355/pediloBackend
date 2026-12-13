import { describe, expect, it, vi } from 'vitest';
import type {
  PublicBusinessCatalog,
  PublicBusinessRepository,
  PublicDiscountPrice,
} from '../ports/PublicBusinessRepository.js';
import { GetPublicBusinessCatalog } from './GetPublicBusinessCatalog.js';

const catalog = {
  business: { id: 'business-1', slug: 'tacos' },
  menus: [],
} as unknown as PublicBusinessCatalog;
const discounts: PublicDiscountPrice[] = [
  {
    productId: 'p1',
    priceOriginal: 10,
    priceFinal: 8,
    price_original: 10,
    price_final: 8,
    discount: null,
  },
];

function repository(overrides: Partial<PublicBusinessRepository> = {}) {
  return {
    getCatalogBySlug: vi.fn().mockResolvedValue(catalog),
    getActiveDiscountsBySlug: vi.fn(),
    getActiveDiscountsForCatalog: vi.fn().mockResolvedValue(discounts),
    getSlugByQrCodeToken: vi.fn(),
    getSlugByOwnerId: vi.fn().mockResolvedValue('tacos'),
    markPreviousSlugVisited: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } satisfies PublicBusinessRepository;
}

describe('GetPublicBusinessCatalog.executeForOwner', () => {
  it('loads the owner catalog by its public slug and prices it from that same catalog', async () => {
    const repo = repository();
    const result = await new GetPublicBusinessCatalog(repo).executeForOwner('user-1');

    expect(repo.getSlugByOwnerId).toHaveBeenCalledWith('user-1');
    // La misma lectura (y la misma caché) que usa el menú público.
    expect(repo.getCatalogBySlug).toHaveBeenCalledWith('tacos');
    expect(repo.getActiveDiscountsForCatalog).toHaveBeenCalledWith(catalog);
    expect(repo.getActiveDiscountsBySlug).not.toHaveBeenCalled();
    expect(result).toEqual({ catalog, discounts });
  });

  it('returns null when the user has no business yet', async () => {
    const repo = repository({ getSlugByOwnerId: vi.fn().mockResolvedValue(null) });
    await expect(new GetPublicBusinessCatalog(repo).executeForOwner('user-1')).resolves.toBeNull();
    expect(repo.getCatalogBySlug).not.toHaveBeenCalled();
  });

  it('keeps the catalog available when active discounts cannot be loaded', async () => {
    const repo = repository({
      getActiveDiscountsForCatalog: vi.fn().mockRejectedValue(new Error('database unavailable')),
    });
    await expect(new GetPublicBusinessCatalog(repo).executeForOwner('user-1')).resolves.toEqual({
      catalog,
      discounts: [],
    });
  });
});
