export interface CreateProductDTO {
  categoryId: string;
  name: string;
  description?: string | null;
  price: number;
  packagingPrice?: number | null;
  isAvailable?: boolean;
  imageUrl?: string | null;
  imageFile?: import('../../domain/entities/ProductImage.js').ProductImageFile;
}

export interface UpdateProductDTO {
  name?: string;
  description?: string | null;
  price?: number;
  packagingPrice?: number | null;
  imageUrl?: string | null;
  categoryId?: string;
  isAvailable?: boolean;
  imageFile?: import('../../domain/entities/ProductImage.js').ProductImageFile;
  sortOrder?: number;
}

export interface ProductListDTO {
  businessId?: string;
  categoryId?: string;
  isAvailable?: boolean;
}
