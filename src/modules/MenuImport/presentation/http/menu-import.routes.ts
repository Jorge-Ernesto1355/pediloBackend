import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { imageFileFilter } from '@/shared/validation/image-file.js';
import { prisma } from '@/libs/prisma.js';
import { env } from '@/shared/config/env.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { PasswordRecoveryRateLimiter } from '@/modules/auth/presentation/http/passwordRecoveryRateLimiter.js';
import { invalidatePublicMenuAfterSuccess } from '@/modules/Business/presentation/http/public-menu-invalidation.middleware.js';
import { ScanMenuImages } from '../../application/useCases/ScanMenuImages.js';
import { ImportMenuDraft } from '../../application/useCases/ImportMenuDraft.js';
import { PrismaMenuImportRepository } from '../../infrastructure/persistence/PrismaMenuImportRepository.js';
import {
  AnthropicMenuImageReader,
  MENU_SCAN_MODEL,
} from '../../infrastructure/ai/AnthropicMenuImageReader.js';
import { MenuImportController } from './MenuImportController.js';
import { MENU_SCAN_MAX_IMAGE_BYTES, MENU_SCAN_MAX_IMAGES } from './menu-import.schemas.js';

const repository = new PrismaMenuImportRepository(prisma);
const controller = new MenuImportController(
  new ScanMenuImages(
    repository,
    new AnthropicMenuImageReader(env.MENU_SCAN_ANTHROPIC_API_KEY, MENU_SCAN_MODEL),
  ),
  new ImportMenuDraft(repository),
);
const requireAuth = createRequireAuth(authProvider);

// Cada escaneo cuesta dinero en el proveedor de IA: límite por usuario y por hora.
const scanRateLimiter = new PasswordRecoveryRateLimiter();
const limitScansPerUser = scanRateLimiter.middleware(
  env.MENU_SCAN_HOURLY_LIMIT,
  60 * 60 * 1000,
  (request) => `menu-scan:${request.user?.id ?? request.ip ?? 'unknown'}`,
);

const uploadMenuPhotos = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MENU_SCAN_MAX_IMAGE_BYTES, files: MENU_SCAN_MAX_IMAGES },
  fileFilter: imageFileFilter('MENU_IMPORT_UNSUPPORTED_IMAGE'),
}).array('images', MENU_SCAN_MAX_IMAGES);

/** Traduce los errores de multer (foto muy pesada, demasiadas fotos) a respuestas 400/413. */
const receiveMenuPhotos: RequestHandler = (request, response, next) => {
  uploadMenuPhotos(request, response, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      response.status(tooLarge ? 413 : 400).json({
        error: {
          code: tooLarge ? 'MENU_IMPORT_IMAGE_TOO_LARGE' : 'MENU_IMPORT_TOO_MANY_IMAGES',
          message: tooLarge
            ? `Each photo must weigh ${MENU_SCAN_MAX_IMAGE_BYTES / 1024 / 1024} MB or less`
            : `Upload at most ${MENU_SCAN_MAX_IMAGES} photos at once`,
        },
      });
      return;
    }
    next(error);
  });
};

export const menuImportRouter = Router();
menuImportRouter.post(
  '/:businessId/menus/:menuId/import/scan',
  requireAuth,
  limitScansPerUser,
  receiveMenuPhotos,
  controller.scan,
);
menuImportRouter.post(
  '/:businessId/menus/:menuId/import',
  requireAuth,
  invalidatePublicMenuAfterSuccess,
  controller.import,
);
