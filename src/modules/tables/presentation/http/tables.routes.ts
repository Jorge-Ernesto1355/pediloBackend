import { Router } from 'express';
import { prisma } from '@/libs/prisma.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { PrismaOrderRepository } from '@/modules/orders/infrastructure/persistence/PrismaOrderRepository.js';
import { env } from '@/shared/config/env.js';
import { PublicRateLimiter } from '@/modules/publicRateLimit/application/PublicRateLimiter.js';
import { PrismaRateLimitStore } from '@/modules/publicRateLimit/infrastructure/PrismaRateLimitStore.js';
import { RATE_LIMIT_CLEANUP } from '@/modules/publicRateLimit/domain/publicRateLimitConfig.js';
import { publicTableRateLimit } from '@/modules/publicRateLimit/presentation/publicRateLimitMiddleware.js';
import {
  ArchiveTable,
  CreateTable,
  CreateTablesBatch,
  RegenerateTableQr,
  UpdateTable,
} from '../../application/useCases/tableUseCases.js';
import {
  CancelDinerOrder,
  CloseTableSession,
  CreateDinerOrder,
  GetPublicTable,
  GetTableDaySummary,
  ListPastTableSessions,
  OpenTableSession,
  StartDinerSession,
  TableSettingsUseCase,
  VerifyTableSession,
} from '../../application/useCases/tableServiceUseCases.js';
import {
  AttendTableCall,
  CancelMoveRequest,
  DecideMoveRequest,
  GetDinerStatus,
  GetTableAlerts,
  GetMoveOptions,
  GetTableWithActivity,
  ListPendingCalls,
  ListTablesWithActivity,
  MoveDiner,
  RequestTableCall,
  StaffMoveTable,
} from '../../application/useCases/tableActivityUseCases.js';
import { PrismaTableActivityRepository } from '../../infrastructure/persistence/PrismaTableActivityRepository.js';
import { sseTableEvents } from '../../infrastructure/events/TableEventsAdapter.js';
import { hashDinerToken } from '../../domain/dinerTokens.js';
import { isWellFormedTableToken } from '../../domain/tableRules.js';
import { PrismaTableRepository } from '../../infrastructure/persistence/PrismaTableRepository.js';
import { PrismaTableServiceRepository } from '../../infrastructure/persistence/PrismaTableServiceRepository.js';
import { PublicTablesController } from './PublicTablesController.js';
import { requireRestaurantOpen } from './restaurantOpenGuard.js';
import { toOrderingDTO } from '@/modules/hours/presentation/http/orderingDTO.js';
import { RejectPendingWhenClosed } from '../../application/useCases/closingUseCases.js';
import { orderingHoursService } from '@/modules/hours/presentation/http/hours.routes.js';
import { hoursEvents } from '@/modules/hours/application/hoursEvents.js';
import { TablesController } from './TablesController.js';

const repository = new PrismaTableRepository(prisma);
const service = new PrismaTableServiceRepository(prisma);
const activity = new PrismaTableActivityRepository(prisma);
const tableOrders = new PrismaOrderRepository(prisma);

/**
 * Pedidos por QR pendientes al cerrar → "Rechazado: Restaurante cerrado". Tres disparadores:
 * "Cerrar ahora" (evento inmediato), la consulta de alertas del panel y un barrido periódico en
 * el servidor (cubre el cierre por horario aunque nadie tenga el panel abierto).
 */
const closing = new RejectPendingWhenClosed(tableOrders, orderingHoursService, sseTableEvents);
hoursEvents.onClosed((businessId) => {
  closing.forBusiness(businessId).catch(() => undefined);
});
export const CLOSING_SWEEP_INTERVAL_MS = 60_000;
/** Se arranca desde server.ts (no desde createApp, para que las pruebas no dejen timers). */
export function startClosingSweep(intervalMs = CLOSING_SWEEP_INTERVAL_MS) {
  const timer = setInterval(() => {
    closing.sweep().catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

const controller = new TablesController({
  list: new ListTablesWithActivity(repository, service, activity, orderingHoursService),
  get: new GetTableWithActivity(repository, service, activity, orderingHoursService),
  create: new CreateTable(repository),
  createBatch: new CreateTablesBatch(repository),
  update: new UpdateTable(repository),
  archive: new ArchiveTable(repository),
  regenerateQr: new RegenerateTableQr(repository),
  openSession: new OpenTableSession(repository, service),
  closeSession: new CloseTableSession(repository, service),
  pastSessions: new ListPastTableSessions(repository, service),
  daySummary: new GetTableDaySummary(repository, service),
  verifySession: new VerifyTableSession(repository, service),
  settings: new TableSettingsUseCase(repository, service),
  pendingCalls: new ListPendingCalls(repository, activity),
  attendCall: new AttendTableCall(repository, activity, sseTableEvents),
  decideMoveRequest: new DecideMoveRequest(repository, activity, sseTableEvents),
  alerts: new GetTableAlerts(repository, activity, closing),
  staffMove: new StaffMoveTable(repository, activity, sseTableEvents),
});
const requireAuth = createRequireAuth(authProvider);

/**
 * Panel del restaurante, montado en /api/v1/businesses (antes de businessRouter, que
 * tiene GET /:id). El restaurante sale siempre de la sesión.
 */
export const tablesRouter = Router();
tablesRouter.get('/tables', requireAuth, controller.list);
tablesRouter.post('/tables', requireAuth, controller.create);
tablesRouter.post('/tables/batch', requireAuth, controller.createBatch);
// Avisos de las mesas (antes de /tables/:tableId).
tablesRouter.get('/tables/calls', requireAuth, controller.pendingCalls);
tablesRouter.get('/tables/alerts', requireAuth, controller.alerts);
tablesRouter.get('/tables/settings', requireAuth, controller.getSettings);
tablesRouter.put('/tables/settings', requireAuth, controller.updateSettings);
tablesRouter.post('/tables/calls/:callId/attend', requireAuth, controller.attendCall);
tablesRouter.post(
  '/tables/move-requests/:requestId/approve',
  requireAuth,
  controller.approveMoveRequest,
);
tablesRouter.post(
  '/tables/move-requests/:requestId/reject',
  requireAuth,
  controller.rejectMoveRequest,
);
tablesRouter.get('/tables/:tableId', requireAuth, controller.get);
tablesRouter.patch('/tables/:tableId', requireAuth, controller.update);
tablesRouter.delete('/tables/:tableId', requireAuth, controller.archive);
tablesRouter.post('/tables/:tableId/qr', requireAuth, controller.regenerateQr);
tablesRouter.post('/tables/:tableId/session', requireAuth, controller.openSession);
tablesRouter.post('/tables/:tableId/session/close', requireAuth, controller.closeSession);
tablesRouter.get('/tables/:tableId/sessions', requireAuth, controller.pastSessions);
tablesRouter.get('/tables/:tableId/day-summary', requireAuth, controller.daySummary);
tablesRouter.post('/tables/:tableId/session/verify', requireAuth, controller.verifySession);
tablesRouter.post('/tables/:tableId/move', requireAuth, controller.staffMove);

const publicController = new PublicTablesController({
  getTable: new GetPublicTable(service),
  startSession: new StartDinerSession(service),
  status: new GetDinerStatus(service, activity),
  createOrder: new CreateDinerOrder(service, tableOrders),
  cancelOrder: new CancelDinerOrder(service, tableOrders),
  requestCall: new RequestTableCall(service, activity, sseTableEvents),
  moveOptions: new GetMoveOptions(service, activity),
  move: new MoveDiner(service, activity, sseTableEvents),
  cancelMoveRequest: new CancelMoveRequest(service, activity, sseTableEvents),
  ordering: async (businessId) => toOrderingDTO(await orderingHoursService.statusFor(businessId)),
  activation: async (businessId, tableId) => {
    const { activationRequired } = await service.tableSettings(businessId);
    return {
      required: activationRequired,
      active: activationRequired ? await service.hasOpenSession(tableId) : true,
    };
  },
});
/**
 * Limitador por capas persistente (PostgreSQL): comensal, mesa, IP y restaurante, con bloqueo
 * progresivo, límite contra escaneo de tokens y rechazos acumulados. Configuración en
 * modules/publicRateLimit/domain/publicRateLimitConfig.ts.
 */
const publicRateLimiter = new PublicRateLimiter(new PrismaRateLimitStore(prisma));

/** Limpieza periódica de contadores vencidos y bloqueos viejos (se arranca en server.ts). */
export function startRateLimitCleanup(intervalMs = RATE_LIMIT_CLEANUP.intervalMs) {
  const timer = setInterval(() => {
    publicRateLimiter.cleanup(RATE_LIMIT_CLEANUP.keepBlocksDays).catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Comensal sin registro, montado en /api/v1/public. */
export const publicTablesRouter = Router();
// 1) Límites por capas (antes de todo, para que el abuso no llegue a la base de negocio).
publicTablesRouter.use(
  '/tables/:token',
  publicTableRateLimit({
    limiter: publicRateLimiter,
    secret: env.BETTER_AUTH_SECRET,
    hashToken: hashDinerToken,
    findTable: async (token) => {
      if (!isWellFormedTableToken(token)) return null;
      const table = await service.findPublicTable(token);
      return table ? { businessId: table.businessId, tableId: table.tableId } : null;
    },
  }),
);
// 2) "Restaurante abierto": un solo guardia para todas las escrituras públicas de mesa.
publicTablesRouter.use(
  '/tables/:token',
  requireRestaurantOpen({
    businessIdForToken: async (token) => (await service.findPublicTable(token))?.businessId ?? null,
    statusFor: (businessId) => orderingHoursService.statusFor(businessId),
  }),
);
publicTablesRouter.get('/tables/:token', publicController.getTable);
publicTablesRouter.post('/tables/:token/diner-session', publicController.startSession);
publicTablesRouter.get('/tables/:token/orders', publicController.listOrders);
publicTablesRouter.post('/tables/:token/orders', publicController.createOrder);
publicTablesRouter.post('/tables/:token/orders/:orderId/cancel', publicController.cancelOrder);
publicTablesRouter.post('/tables/:token/calls', publicController.requestCall);
publicTablesRouter.get('/tables/:token/move-options', publicController.moveOptions);
publicTablesRouter.post('/tables/:token/move', publicController.move);
publicTablesRouter.post(
  '/tables/:token/move-requests/:requestId/cancel',
  publicController.cancelMoveRequest,
);
