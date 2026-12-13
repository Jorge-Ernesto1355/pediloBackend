export interface PublicBusinessCatalog {
  business: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    logoUrl: string | null;
    logoBlurUrl: string | null;
    coverUrl: string | null;
    coverBlurUrl: string | null;
    whatsappNumber: string | null;
    paymentCardAvailable: boolean;
    payment_card_available?: boolean;
    /** Envío a domicilio: solo `enabled` si la configuración está completa y válida. */
    delivery?: { enabled: boolean; maxDeliveryKm: number | null };
    /** Cobra desechables en pedidos para llevar y a domicilio (ver PublicProduct.packagingPrice). */
    packagingEnabled?: boolean;
    ubication: string | null;
    ubicationMaps: { latitude: number; longitude: number } | null;
    businessSchedule: {
      days: unknown;
      openTime: string;
      closeTime: string;
      isClosed: boolean;
    } | null;
  };
  menus: PublicMenu[];
}

export interface PublicMenu {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  isActive: boolean;
  categories: PublicCategory[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicCategory {
  id: string;
  businessId: string;
  menuId: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  products: PublicProduct[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicProduct {
  id: string;
  businessId: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  /** Desechable por pieza en pedidos para llevar / a domicilio (0 = no cobra). */
  packagingPrice?: number;
  priceOriginal?: number;
  priceFinal?: number;
  price_original?: number;
  price_final?: number;
  discount?: { id: string; name: string; type: 'PERCENT' | 'FIXED'; value: number; label: string; endsAt: Date } | null;
  imageUrl: string | null;
  sortOrder: number;
  isAvailable: boolean;
  optionGroups: PublicOptionGroup[];
  /**
   * Ingredientes que el cliente puede quitar ("Sin cebolla"): solo el nombre, nunca cantidades
   * ni costos. Vacío si el producto no tiene receta.
   */
  ingredients?: { ingredientId: string; name: string }[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicOptionGroup {
  id: string;
  productId: string;
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  sortOrder: number;
  isActive: boolean;
  options: PublicOption[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicOption {
  id: string;
  optionGroupId: string;
  name: string;
  price: number;
  minSelections: number;
  maxSelections: number;
  sortOrder: number;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicBusinessRepository {
  getCatalogBySlug(slug: string): Promise<PublicBusinessCatalog | null>;
  getActiveDiscountsBySlug(slug: string): Promise<PublicDiscountPrice[] | null>;
  /** Precios con los descuentos vigentes de un catálogo ya cargado (sin volver a leerlo). */
  getActiveDiscountsForCatalog(catalog: PublicBusinessCatalog): Promise<PublicDiscountPrice[]>;
  getSlugByQrCodeToken(token: string): Promise<string | null>;
  /** Slug actual del negocio del usuario, o null si aún no tiene negocio. */
  getSlugByOwnerId(userId: string): Promise<string | null>;
  /** Alguien abrió el menú con una URL anterior: sigue apartada (ver SLUG_RELEASE_AFTER_DAYS). */
  markPreviousSlugVisited(slug: string): Promise<void>;
}

/** Catálogo del propio negocio para capturar órdenes desde el panel. */
export interface OwnerOrderCatalog {
  catalog: PublicBusinessCatalog;
  discounts: PublicDiscountPrice[];
}

export interface PublicDiscountPrice {
  productId: string;
  priceOriginal: number;
  priceFinal: number;
  price_original: number;
  price_final: number;
  discount: NonNullable<PublicProduct['discount']> | null;
}
