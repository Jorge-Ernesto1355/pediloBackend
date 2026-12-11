import { Router } from 'express';
import multer from 'multer';
import { imageFileFilter } from '@/shared/validation/image-file.js';
import { prisma } from '@/libs/prisma.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { CreateBusiness } from '../../application/useCases/CreateBusiness.js';
import { DeleteBusiness } from '../../application/useCases/DeleteBusiness.js';
import { GetBusiness } from '../../application/useCases/GetBusiness.js';
import { ListBusinesses } from '../../application/useCases/ListBusinesses.js';
import { UpdateBusiness } from '../../application/useCases/UpdateBusiness.js';
import { PrismaBusinessRepository } from '../../infrastructure/persistence/PrismaBusinessRepository.js';
import { BusinessController } from './BusinessController.js';
import { CloudinaryImageStorage } from '../../infrastructure/storage/CloudinaryImageStorage.js';
import { invalidatePublicMenuAfterSuccess } from './public-menu-invalidation.middleware.js';
import { cacheCreateMenuResponse } from '@/shared/cache/CreateMenuResponseCache.js';
import {
  GetBusinessSetup,
  UpdateBusinessSetupStep,
} from '../../application/useCases/BusinessSetupUseCases.js';
import { PrismaBusinessSetupRepository } from '../../infrastructure/persistence/PrismaBusinessSetupRepository.js';
import { BusinessSetupController } from './BusinessSetupController.js';

const repository = new PrismaBusinessRepository(prisma);
const imageStorage = new CloudinaryImageStorage();
const uploadBusinessImages = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 2 },
  fileFilter: imageFileFilter(),
});
const controller = new BusinessController(
  new CreateBusiness(repository, imageStorage),
  new GetBusiness(repository),
  new ListBusinesses(repository),
  new UpdateBusiness(repository, imageStorage),
  new DeleteBusiness(repository, imageStorage),
);
const requireAuth = createRequireAuth(authProvider);
const setupRepository = new PrismaBusinessSetupRepository(prisma);
const setupController = new BusinessSetupController(
  new GetBusinessSetup(setupRepository),
  new UpdateBusinessSetupStep(setupRepository),
);

export const businessRouter = Router();
businessRouter.use(invalidatePublicMenuAfterSuccess);
// These legacy public endpoints remain available for frontend compatibility, but
// intentionally return empty payloads and never invoke a repository or use case.
// The supported public business read endpoint is the catalog route.
businessRouter.get('/', (_request, response) => response.status(200).json([]));
businessRouter.get('/slug/:slug', (_request, response) => response.status(200).json({}));
businessRouter.get('/mine', requireAuth, cacheCreateMenuResponse, controller.getMine);
// Primeros pasos: sin caché (cambia al guardar WhatsApp o productos, que viven en otros módulos).
businessRouter.get('/mine/setup', requireAuth, setupController.get);
businessRouter.patch('/mine/setup', requireAuth, setupController.update);
businessRouter.post(
  '/',
  requireAuth,
  uploadBusinessImages.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  controller.create,
);
businessRouter.get('/:id', (_request, response) => response.status(200).json({}));
businessRouter.patch(
  '/:id',
  requireAuth,
  uploadBusinessImages.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  controller.update,
);
businessRouter.delete('/:id', requireAuth, controller.delete);
