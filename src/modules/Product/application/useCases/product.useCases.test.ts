import { describe, expect, it, vi } from 'vitest';
import { Product } from '../../domain/entities/Product.js';
import {
  InvalidProductImageError,
  ProductNotFoundError,
  ProductSameCategoryError,
} from '../../domain/errors/ProductErrors.js';
import { ProductRepository } from '../../domain/ports/ProductRepository.js';
import { CreateProduct } from './CreateProduct.js';
import { DeleteProduct } from './DeleteProduct.js';
import { GetProduct } from './GetProduct.js';
import { ListProducts } from './ListProducts.js';
import { MoveProductToCategory } from './MoveProductToCategory.js';
import { ReorderProducts } from './ReorderProducts.js';
import { SetProductAvailable } from './SetProductAvailable.js';
import { UpdateProduct } from './UpdateProduct.js';

const product = Product.create({
  id: 'product-1',
  businessId: 'business-1',
  categoryId: 'category-1',
  type: 'PRODUCT',
  name: 'Cola',
  description: null,
  price: 20,
  imageUrl: null,
  sortOrder: 0,
  isAvailable: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});
const movedProduct = Product.create({ ...product.toJSON(), categoryId: 'category-2' });

function repository(): ProductRepository {
  return {
    create: vi.fn().mockResolvedValue(product),
    getById: vi.fn().mockResolvedValue(product),
    list: vi.fn().mockResolvedValue([product]),
    update: vi.fn().mockResolvedValue(product),
    delete: vi.fn().mockResolvedValue(true),
    setAvailable: vi.fn().mockResolvedValue(product),
    moveToCategory: vi.fn().mockResolvedValue(product),
    reorder: vi.fn().mockResolvedValue([product]),
    getImage: vi.fn().mockResolvedValue(null),
    saveImage: vi.fn(),
  };
}

describe('product use cases', () => {
  it('moves a product through the authenticated business repository', async () => {
    const repo = repository();
    vi.mocked(repo.moveToCategory).mockResolvedValue(movedProduct);
    const result = await new MoveProductToCategory(repo).execute(
      'user-1',
      'product-1',
      'category-2',
    );
    expect(repo.moveToCategory).toHaveBeenCalledWith('user-1', 'product-1', 'category-2');
    expect(result.toJSON().categoryId).toBe('category-2');
  });

  it('creates, gets, lists, updates and changes availability', async () => {
    const repo = repository();
    await new CreateProduct(repo).execute('user-1', 'business-1', {
      categoryId: 'category-1',
      name: 'Cola',
      price: 20,
    });
    await new GetProduct(repo).execute('user-1', 'product-1');
    await new ListProducts(repo).execute('user-1', { categoryId: 'category-1' });
    await new UpdateProduct(repo).execute('user-1', 'product-1', { name: 'Cola Zero' });
    await new SetProductAvailable(repo).execute('user-1', 'product-1', false);
    expect(repo.create).toHaveBeenCalled();
    expect(repo.getById).toHaveBeenCalledWith('user-1', 'product-1');
    expect(repo.list).toHaveBeenCalledWith('user-1', { categoryId: 'category-1' });
    expect(repo.update).toHaveBeenCalledWith('user-1', 'product-1', { name: 'Cola Zero' });
    expect(repo.setAvailable).toHaveBeenCalledWith('user-1', 'product-1', false);
  });

  it('deletes and reorders products', async () => {
    const repo = repository();
    await new DeleteProduct(repo).execute('user-1', 'product-1');
    await new ReorderProducts(repo).execute('user-1', 'category-1', ['product-1']);
    expect(repo.delete).toHaveBeenCalledWith('user-1', 'product-1');
    expect(repo.reorder).toHaveBeenCalledWith('user-1', 'category-1', ['product-1']);
  });

  it('propagates not-found and same-category business errors', async () => {
    const missing = repository();
    vi.mocked(missing.getById).mockResolvedValue(null);
    await expect(new GetProduct(missing).execute('user-1', 'missing')).rejects.toBeInstanceOf(
      ProductNotFoundError,
    );
    const sameCategory = repository();
    vi.mocked(sameCategory.moveToCategory).mockRejectedValue(new ProductSameCategoryError());
    await expect(
      new MoveProductToCategory(sameCategory).execute('user-1', 'product-1', 'category-1'),
    ).rejects.toBeInstanceOf(ProductSameCategoryError);
  });

  it('keeps the current photo when the new one is rejected by storage', async () => {
    const repo = repository();
    repo.getImage = vi.fn().mockResolvedValue({
      url: 'u',
      publicId: 'product-images/products/product-1',
      blurUrl: null,
    });
    const storage = {
      upload: vi.fn().mockRejectedValue(new InvalidProductImageError()),
      delete: vi.fn(),
    };
    const imageFile = { buffer: Buffer.from('broken'), mimetype: 'image/png' };

    await expect(
      new UpdateProduct(repo, storage).execute('user-1', 'product-1', { imageFile }),
    ).rejects.toBeInstanceOf(InvalidProductImageError);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(repo.saveImage).not.toHaveBeenCalled();
  });

  it('does not delete the new photo when it overwrites the same public id', async () => {
    const repo = repository();
    const publicId = 'product-images/products/product-1';
    repo.getImage = vi.fn().mockResolvedValue({ url: 'old', publicId, blurUrl: null });
    const storage = {
      upload: vi.fn().mockResolvedValue({ url: 'new', publicId, blurUrl: null }),
      delete: vi.fn(),
    };
    const imageFile = { buffer: Buffer.from('png'), mimetype: 'image/png' };

    await new UpdateProduct(repo, storage).execute('user-1', 'product-1', { imageFile });
    expect(repo.saveImage).toHaveBeenCalledOnce();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('deletes the previous photo only after the new one is saved under another id', async () => {
    const repo = repository();
    repo.getImage = vi.fn().mockResolvedValue({ url: 'old', publicId: 'old-id', blurUrl: null });
    const storage = {
      upload: vi.fn().mockResolvedValue({ url: 'new', publicId: 'new-id', blurUrl: null }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const imageFile = { buffer: Buffer.from('png'), mimetype: 'image/png' };

    await new UpdateProduct(repo, storage).execute('user-1', 'product-1', { imageFile });
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith('old-id');
  });

  it('deletes the product photo from storage after the product is deleted', async () => {
    const repo = repository();
    repo.getImage = vi.fn().mockResolvedValue({ publicId: 'product-images/products/product-1' });
    const storage = { upload: vi.fn(), delete: vi.fn().mockResolvedValue(undefined) };

    await new DeleteProduct(repo, storage).execute('user-1', 'product-1');
    expect(repo.delete).toHaveBeenCalledWith('user-1', 'product-1');
    expect(storage.delete).toHaveBeenCalledWith('product-images/products/product-1');
  });

  it('keeps the photo when the product cannot be deleted', async () => {
    const repo = repository();
    repo.getImage = vi.fn().mockResolvedValue({ publicId: 'product-images/products/product-1' });
    repo.delete = vi.fn().mockRejectedValue(new Error('PRODUCT_HAS_ORDERS'));
    const storage = { upload: vi.fn(), delete: vi.fn() };

    await expect(new DeleteProduct(repo, storage).execute('user-1', 'product-1')).rejects.toThrow();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('still deletes the product when storage cleanup fails', async () => {
    const repo = repository();
    repo.getImage = vi.fn().mockResolvedValue({ publicId: 'product-images/products/product-1' });
    const storage = { upload: vi.fn(), delete: vi.fn().mockRejectedValue(new Error('down')) };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      new DeleteProduct(repo, storage).execute('user-1', 'product-1'),
    ).resolves.toBeUndefined();
  });

  it('uploads the product photo into its business folder', async () => {
    const repo = repository();
    const storage = {
      upload: vi.fn().mockResolvedValue({ url: 'u', publicId: 'p', blurUrl: 'b' }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const imageFile = { buffer: Buffer.from('png'), mimetype: 'image/png' };

    await new UpdateProduct(repo, storage).execute('user-1', 'product-1', { imageFile });
    expect(storage.upload).toHaveBeenCalledWith(
      imageFile,
      'businesses/business-1/products/product-1',
    );
  });
});
