import { Router } from 'express';
import { prisma } from '@/libs/prisma.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { invalidatePublicMenuAfterSuccess } from '@/modules/Business/presentation/http/public-menu-invalidation.middleware.js';
import {
  CloseOrderingNow,
  GetOrderingHours,
  OrderingHoursService,
  ReopenOrdering,
  SetPublicMenuEnabled,
  UpdateOrderingHours,
} from '../../application/useCases/hoursUseCases.js';
import { PrismaHoursRepository } from '../../infrastructure/persistence/PrismaHoursRepository.js';
import { HoursController } from './HoursController.js';
import { PublicOrderingController } from './PublicOrderingController.js';
import { loyaltyRateLimit, byIp } from '@/modules/loyalty/presentation/http/loyaltyRateLimit.js';

const repository = new PrismaHoursRepository(prisma);
const controller = new HoursController({
  get: new GetOrderingHours(repository),
  update: new UpdateOrderingHours(repository),
  closeNow: new CloseOrderingNow(repository),
  reopen: new ReopenOrdering(repository),
  setPublicMenu: new SetPublicMenuEnabled(repository),
});
const requireAuth = createRequireAuth(authProvider);

/** Servicio compartido: ¿el restaurante acepta pedidos por QR ahora? */
export const orderingHoursService = new OrderingHoursService(repository);

/** Ajustes → Horario y pedidos. Montado en /api/v1/businesses (antes de businessRouter). */
export const hoursRouter = Router();
hoursRouter.use('/ordering-hours', invalidatePublicMenuAfterSuccess);
hoursRouter.get('/ordering-hours', requireAuth, controller.get);
hoursRouter.put('/ordering-hours', requireAuth, controller.update);
hoursRouter.post('/ordering-hours/close-now', requireAuth, controller.closeNow);
hoursRouter.post('/ordering-hours/reopen', requireAuth, controller.reopen);
// Switch del menú público (junto a "Copiar enlace"): { enabled: boolean }.
hoursRouter.put('/ordering-hours/public-menu', requireAuth, controller.setPublicMenu);

/**
 * Público, montado en /api/v1/public: el menú consulta si el restaurante acepta pedidos ahora.
 * Nunca se cachea: el catálogo público sí lo está, así que el estado vive aparte.
 */
const publicOrdering = new PublicOrderingController(orderingHoursService);
export const publicOrderingRouter = Router();
publicOrderingRouter.get(
  '/businesses/:businessId/ordering',
  loyaltyRateLimit(120, 60_000, byIp),
  publicOrdering.show,
);
