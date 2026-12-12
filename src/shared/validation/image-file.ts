import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import type { Options as MulterOptions } from 'multer';
import { AppError } from '@/shared/errors/app-error.js';

type ImageFileLike = {
  buffer: Buffer;
  mimetype: string;
};

const signatures: ReadonlyArray<{ mimetype: string; bytes: number[] }> = [
  { mimetype: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mimetype: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mimetype: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
];

export function isSupportedImageFile(file: ImageFileLike): boolean {
  if (file.mimetype === 'image/webp') {
    return (
      file.buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      file.buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  const signature = signatures.find(({ mimetype }) => mimetype === file.mimetype);
  return Boolean(signature && signature.bytes.every((byte, index) => file.buffer[index] === byte));
}

/** Formatos que el servidor acepta (sus firmas se comprueban con isSupportedImageFile). */
export const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/** Respuesta para un archivo que no es una imagen admitida o cuyo contenido no coincide. */
export const UNSUPPORTED_IMAGE_RESPONSE = {
  error: { code: 'UNSUPPORTED_IMAGE', message: 'Unsupported or invalid image file' },
} as const;

/**
 * Filtro de multer: un archivo que no es JPG, PNG, WebP o GIF se rechaza con un error claro en vez
 * de descartarse en silencio (antes el producto se guardaba sin foto y sin avisar).
 */
export function imageFileFilter(
  code = 'UNSUPPORTED_IMAGE',
): NonNullable<MulterOptions['fileFilter']> {
  return (_request, file, callback) => {
    if (SUPPORTED_IMAGE_MIME_TYPES.has(file.mimetype)) return callback(null, true);
    callback(new AppError('Unsupported or invalid image file', 400, code));
  };
}

/** Tamaño máximo de la foto de un producto (o combo). */
export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Cuando multer corta la subida por peso, responde 413 con el máximo permitido en el mensaje
 * (el manejador global solo sabe que el archivo es muy grande, no cuál era el límite de la ruta).
 */
export function fileTooLargeHandler(maxBytes: number): ErrorRequestHandler {
  const maxMb = Math.round((maxBytes / 1024 / 1024) * 10) / 10;
  return (error, _request, response, next) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return next(
        new AppError(`The image is too large. The maximum size is ${maxMb} MB`, 413, 'FILE_TOO_LARGE'),
      );
    }
    next(error);
  };
}
