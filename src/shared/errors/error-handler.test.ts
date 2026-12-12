import { describe, expect, it, vi } from 'vitest';
import multer from 'multer';
import type { Request, Response } from 'express';
import { errorHandler } from './error-handler.js';

function run(error: unknown) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  errorHandler(error, {} as Request, { status } as unknown as Response, vi.fn());
  return { status: status.mock.calls[0]?.[0], body: json.mock.calls[0]?.[0] };
}

describe('errorHandler uploads', () => {
  it('answers 413 when an uploaded file is over the size limit', () => {
    const result = run(new multer.MulterError('LIMIT_FILE_SIZE', 'image'));
    expect(result.status).toBe(413);
    expect(result.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('answers 400 for other upload errors', () => {
    const result = run(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'other'));
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe('INVALID_UPLOAD');
  });

  it('keeps unknown errors private', () => {
    const result = run(new Error('secret stack detail'));
    expect(result.status).toBe(500);
    expect(JSON.stringify(result.body)).not.toContain('secret');
  });
});

describe('fileTooLargeHandler', () => {
  it('turns a multer size limit into a 413 that names the maximum', async () => {
    const { fileTooLargeHandler, PRODUCT_IMAGE_MAX_BYTES } = await import(
      '../validation/image-file.js'
    );
    const next = vi.fn();
    fileTooLargeHandler(PRODUCT_IMAGE_MAX_BYTES)(
      new multer.MulterError('LIMIT_FILE_SIZE', 'image'),
      {} as Request,
      {} as Response,
      next,
    );
    const forwarded = next.mock.calls[0]?.[0];
    const result = run(forwarded);
    expect(result.status).toBe(413);
    expect(result.body.error.code).toBe('FILE_TOO_LARGE');
    expect(result.body.error.message).toContain('5 MB');
  });

  it('passes other errors along untouched', async () => {
    const { fileTooLargeHandler } = await import('../validation/image-file.js');
    const next = vi.fn();
    const other = new Error('boom');
    fileTooLargeHandler(1024)(other, {} as Request, {} as Response, next);
    expect(next).toHaveBeenCalledWith(other);
  });
});
