import { Router } from 'express';
import { prisma } from '@/libs/prisma.js';
import { authBaseUrl } from '@/shared/config/env.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { CreateOrder } from '../../application/useCases/CreateOrder.js';
import { CreateRestaurantOrder } from '../../application/useCases/CreateRestaurantOrder.js';
import { GetOrder } from '../../application/useCases/GetOrder.js';
import { CountOrdersByStatus } from '../../application/useCases/CountOrdersByStatus.js';
import { ListOrders } from '../../application/useCases/ListOrders.js';
import { UpdateOrderStatus } from '../../application/useCases/UpdateOrderStatus.js';
import { UpdateOrder } from '../../application/useCases/UpdateOrder.js';
import {
  ApproveTableOrder,
  RejectTableOrder,
} from '../../application/useCases/DecideTableOrder.js';
import { HandOverOrder } from '../../application/useCases/HandOverOrder.js';
import { GetOrderTracking } from '../../application/useCases/GetOrderTracking.js';
import {
  byIp,
  byTokenParam,
  loyaltyRateLimit as publicRateLimit,
} from '@/modules/loyalty/presentation/http/loyaltyRateLimit.js';
import { OrderTrackingController } from './OrderTrackingController.js';
import { PrismaOrderRepository } from '../../infrastructure/persistence/PrismaOrderRepository.js';
import { OrderController } from './OrderController.js';
import { requireAcceptingOrders } from './requireAcceptingOrders.js';
import { orderingHoursService } from '@/modules/hours/presentation/http/hours.routes.js';
const repository = new PrismaOrderRepository(prisma);
const controller = new OrderController(
  new CreateOrder(repository),
  new CreateRestaurantOrder(repository),
  new GetOrder(repository),
  new ListOrders(repository),
  new UpdateOrderStatus(repository),
  new UpdateOrder(repository),
  new ApproveTableOrder(repository),
  new RejectTableOrder(repository),
  new HandOverOrder(repository),
  new CountOrdersByStatus(repository),
);
const requireAuth = createRequireAuth(authProvider);
export const publicOrderRouter = Router();
// Public checkout must never depend on a restaurant session. Keep it in a
// separate router so authenticated middleware cannot accidentally cover it.
publicOrderRouter.post(
  '/:businessId/orders',
  requireAcceptingOrders((businessId) => orderingHoursService.statusFor(businessId)),
  controller.create,
);

/**
 * Público, montado en /api/v1/public: el cliente sigue su solicitud con la llave que recibió
 * al enviarla. La pantalla consulta cada pocos segundos; el límite por llave frena abusos.
 */
const tracking = new OrderTrackingController(new GetOrderTracking(repository, authBaseUrl));
export const publicOrderTrackingRouter = Router();
publicOrderTrackingRouter.get(
  '/orders/track/:token',
  publicRateLimit(120, 60_000, byIp),
  publicRateLimit(40, 60_000, byTokenParam),
  tracking.show,
);

export const orderRouter = Router();
// Restaurant dashboard creation and every read/update route below are authenticated.
orderRouter.post('/:businessId/orders/restaurant', requireAuth, controller.createRestaurant);
orderRouter.get('/:businessId/orders/status-counts', requireAuth, controller.statusCounts);
orderRouter.get('/:businessId/orders', requireAuth, controller.list);
orderRouter.get('/orders/:orderId', requireAuth, controller.get);
orderRouter.patch('/orders/:orderId/status', requireAuth, controller.updateStatus);
orderRouter.patch('/orders/:orderId', requireAuth, controller.update);
// Pedidos por QR de mesa: aceptar (entra a la comanda) o rechazar (con motivo opcional).
orderRouter.post('/orders/:orderId/approve', requireAuth, controller.approve);
orderRouter.post('/orders/:orderId/reject', requireAuth, controller.reject);
// Tablero de cocina: "Entregar pedido" (el pedido sigue READY y sale de la vista activa).
orderRouter.post('/orders/:orderId/hand-over', requireAuth, controller.handOver);
