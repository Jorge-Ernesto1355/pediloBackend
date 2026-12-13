import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { imageFileFilter, isSupportedImageFile } from './image-file.js';

describe('isSupportedImageFile', () => {
  it('accepts a file whose MIME type matches its image signature', () => {
    expect(
      isSupportedImageFile({
        mimetype: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      }),
    ).toBe(true);
  });

  it('rejects a spoofed image MIME type', () => {
    expect(
      isSupportedImageFile({ mimetype: 'image/png', buffer: Buffer.from('not an image') }),
    ).toBe(false);
  });

  it('rejects SVG even with a valid-looking header', () => {
    expect(
      isSupportedImageFile({ mimetype: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') }),
    ).toBe(false);
  });
});

describe('imageFileFilter', () => {
  function filter(mimetype: string, code?: string) {
    let result: { error: unknown; accepted?: boolean } = { error: null };
    imageFileFilter(code)(
      {} as Request,
      { mimetype } as Express.Multer.File,
      ((error: unknown, accepted?: boolean) => {
        result = { error, accepted };
      }) as never,
    );
    return result;
  }

  it('accepts the supported image formats', () => {
    for (const mimetype of ['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
      expect(filter(mimetype)).toEqual({ error: null, accepted: true });
  });

  it('rejects other files with a clear error instead of dropping them', () => {
    for (const mimetype of ['image/svg+xml', 'application/pdf', 'text/x-python', 'image/heic']) {
      const { error } = filter(mimetype);
      expect(error).toMatchObject({ statusCode: 400, code: 'UNSUPPORTED_IMAGE' });
    }
    expect(filter('text/plain', 'MENU_IMPORT_UNSUPPORTED_IMAGE').error).toMatchObject({
      code: 'MENU_IMPORT_UNSUPPORTED_IMAGE',
    });
  });
});
