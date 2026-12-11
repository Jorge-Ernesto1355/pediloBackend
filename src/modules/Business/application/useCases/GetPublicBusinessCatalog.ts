import {
  OwnerOrderCatalog,
  PublicBusinessCatalog,
  PublicDiscountPrice,
  PublicBusinessRepository,
} from '../ports/PublicBusinessRepository.js';

export class GetPublicBusinessCatalog {
  constructor(private readonly repository: PublicBusinessRepository) {}

  execute(slug: string): Promise<PublicBusinessCatalog | null> {
    return this.repository.getCatalogBySlug(slug);
  }

  executeDiscounts(slug: string): Promise<PublicDiscountPrice[] | null> {
    return this.repository.getActiveDiscountsBySlug(slug);
  }

  recordPreviousSlugVisit(slug: string): Promise<void> {
    return this.repository.markPreviousSlugVisited(slug);
  }

  executeSlugByQrCodeToken(token: string): Promise<string | null> {
    return this.repository.getSlugByQrCodeToken(token);
  }

  /**
   * Catálogo del negocio del usuario para «Nueva orden». Lee la misma entrada de caché que el
   * menú público (por slug): si un cliente ya abrió el menú, el panel lo recibe al instante, y
   * si el panel lo cargó primero, el menú público también.
   */
  async executeForOwner(userId: string): Promise<OwnerOrderCatalog | null> {
    const slug = await this.repository.getSlugByOwnerId(userId);
    if (!slug) return null;
    const catalog = await this.repository.getCatalogBySlug(slug);
    if (!catalog) return null;
    // Sin descuentos se puede seguir capturando: el servidor recalcula el total al crear la
    // orden y el panel vuelve a revisar los precios antes de enviarla.
    const discounts = await this.repository.getActiveDiscountsForCatalog(catalog).catch(() => []);
    return { catalog, discounts };
  }
}
