import { ProductNotFoundError } from '../../domain/errors/ProductErrors.js';
import { ProductRepository } from '../../domain/ports/ProductRepository.js';
import { ProductImageStorage } from '../ports/ProductImageStorage.js';

export class DeleteProduct {
  constructor(
    private readonly repository: ProductRepository,
    private readonly imageStorage?: ProductImageStorage,
  ) {}

  async execute(ownerUserId: string, productId: string): Promise<void> {
    // La foto se lee antes de borrar: después ya no hay producto del cual leerla.
    const image =
      this.imageStorage && this.repository.getImage
        ? await this.repository.getImage(ownerUserId, productId)
        : null;
    if (!(await this.repository.delete(ownerUserId, productId))) throw new ProductNotFoundError();
    // Solo cuando el producto ya se borró: si el borrado falla (tiene pedidos, está en un combo),
    // la foto sigue en su lugar. Un fallo de Cloudinary no deshace el borrado.
    if (image)
      await this.imageStorage!.delete(image.publicId).catch((error: unknown) => {
        console.error(
          '[products] no se pudo borrar la imagen en Cloudinary',
          image.publicId,
          error,
        );
      });
  }
}
