import { describe, expect, it } from 'vitest';
import { blurUrlOf, targetPublicId } from './moveImagesToBusinessFolders.js';

describe('moveImagesToBusinessFolders', () => {
  it('plans product and business photos into their business folder', () => {
    expect(
      targetPublicId({
        kind: 'product',
        productId: 'p1',
        businessId: 'b1',
        publicId: 'product-images/products/p1',
        url: 'u',
      }),
    ).toBe('businesses/b1/products/p1');
    expect(
      targetPublicId({
        kind: 'business',
        businessId: 'b1',
        type: 'COVER',
        publicId: 'business-covers/businesses/b1/cover',
        url: 'u',
      }),
    ).toBe('businesses/b1/cover');
  });

  it('skips photos that are already in place', () => {
    expect(
      targetPublicId({
        kind: 'business',
        businessId: 'b1',
        type: 'LOGO',
        publicId: 'businesses/b1/logo',
        url: 'u',
      }),
    ).toBeNull();
  });

  it('builds the blur url like the uploaders do', () => {
    expect(blurUrlOf('https://res.cloudinary.com/x/image/upload/v1/businesses/b1/logo.png')).toBe(
      'https://res.cloudinary.com/x/image/upload/e_blur:1000,q_1,w_50/v1/businesses/b1/logo.png',
    );
  });
});
