export interface CreateCategoryDTO {
  name: string;
  menuId: string;
  description?: string | null;
  packagingPrice?: number | null;
}

export interface UpdateCategoryDTO {
  name?: string;
  description?: string | null;
  /** Desechable por pieza para llevar/domicilio que heredan sus productos; null = sin cobro. */
  packagingPrice?: number | null;
}

export interface ReorderCategoriesDTO {
  categoryIds: string[];
}
