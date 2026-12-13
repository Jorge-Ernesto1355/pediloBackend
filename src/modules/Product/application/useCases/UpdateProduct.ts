import { Product } from '../../domain/entities/Product.js';
import { ProductNotFoundError } from '../../domain/errors/ProductErrors.js';
import { ProductRepository } from '../../domain/ports/ProductRepository.js';
import { UpdateProductDTO } from '../dto/ProductDTO.js';
import { ProductImageStorage } from '../ports/ProductImageStorage.js';
import { productImagePublicId } from '@/shared/images/cloudinary-paths.js';

export class UpdateProduct {
  constructor(
    private readonly repository: ProductRepository,
    private readonly imageStorage?: ProductImageStorage,
  ) {}

  async execute(ownerUserId: string, productId: string, dto: UpdateProductDTO): Promise<Product> {
    const { imageFile, ...fields } = dto;
    if (
      imageFile &&
      (!this.imageStorage || !this.repository.getImage || !this.repository.saveImage)
    )
      throw new Error('Product image services are not configured');
    const existing = imageFile ? await this.repository.getById(ownerUserId, productId) : null;
    if (imageFile && !existing) throw new ProductNotFoundError();
    // La foto actual se conserva hasta que la nueva sube bien: un archivo que el almacenamiento
    // rechaza (corrupto, truncado) no deja al producto sin imagen.
    const currentImage = imageFile ? await this.repository.getImage!(ownerUserId, productId) : null;
    if (imageFile) {
      let uploadedPublicId: string | undefined;
      try {
        // Una foto guardada con la ruta anterior pasa a la carpeta del negocio; la vieja se borra
        // abajo porque su public_id ya no coincide.
        const image = await this.imageStorage!.upload(
          imageFile,
          productImagePublicId(existing!.toJSON().businessId, productId),
        );
        uploadedPublicId = image.publicId;
        const product = await this.repository.update(ownerUserId, productId, fields);
        if (!product) throw new ProductNotFoundError();
        await this.repository.saveImage!(ownerUserId, productId, image);
      } catch (error) {
        // Mismo publicId que la foto actual (se sobrescribe): borrarlo la eliminaría también.
        if (uploadedPublicId && uploadedPublicId !== currentImage?.publicId)
          await this.imageStorage!.delete(uploadedPublicId).catch(() => undefined);
        throw error;
      }
      if (currentImage && currentImage.publicId !== uploadedPublicId)
        await this.imageStorage!.delete(currentImage.publicId).catch(() => undefined);
    } else {
      const product = await this.repository.update(ownerUserId, productId, fields);
      if (!product) throw new ProductNotFoundError();
      return product;
    }
    return (await this.repository.getById(ownerUserId, productId))!;
  }
}
