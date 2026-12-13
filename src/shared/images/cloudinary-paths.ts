/**
 * Dónde vive cada foto en Cloudinary: una carpeta por negocio, con el id del negocio (no cambia,
 * a diferencia del slug). Así en la biblioteca de medios se ve qué foto es de qué negocio.
 *
 *   businesses/{businessId}/logo
 *   businesses/{businessId}/cover
 *   businesses/{businessId}/products/{productId}
 */
export const BUSINESSES_ROOT = 'businesses';

export function businessImagePublicId(businessId: string, type: 'logo' | 'cover'): string {
  return `${BUSINESSES_ROOT}/${businessId}/${type}`;
}

export function productImagePublicId(businessId: string, productId: string): string {
  return `${BUSINESSES_ROOT}/${businessId}/products/${productId}`;
}

/**
 * Carpeta de la biblioteca de medios (la cuenta usa carpetas dinámicas: la carpeta visible es
 * asset_folder, no el public_id). Es la ruta del public_id sin el nombre del archivo.
 */
export function assetFolderOf(publicId: string): string {
  const slash = publicId.lastIndexOf('/');
  return slash > 0 ? publicId.slice(0, slash) : '';
}
