import { describe, expect, it } from 'vitest';
import { assetFolderOf, businessImagePublicId, productImagePublicId } from './cloudinary-paths.js';

describe('cloudinary paths', () => {
  it('keeps every photo of a business in its own folder', () => {
    expect(businessImagePublicId('biz-1', 'logo')).toBe('businesses/biz-1/logo');
    expect(businessImagePublicId('biz-1', 'cover')).toBe('businesses/biz-1/cover');
    expect(productImagePublicId('biz-1', 'prod-9')).toBe('businesses/biz-1/products/prod-9');
  });

  it('derives the media library folder from the public id', () => {
    expect(assetFolderOf('businesses/biz-1/logo')).toBe('businesses/biz-1');
    expect(assetFolderOf('businesses/biz-1/products/prod-9')).toBe('businesses/biz-1/products');
    expect(assetFolderOf('loose')).toBe('');
  });
});
