import express from 'express';
import { queryMetricsMiddleware } from './shared/observability/queryMetrics.js';
import cors from 'cors';
import helmet from 'helmet';
import { toNodeHandler } from 'better-auth/node';

import { authRouter } from './modules/auth/presentation/http/auht.routes';
import { getSessionCache } from './modules/auth/presentation/http/auth.dependencies.js';
import { businessRouter } from './modules/Business/presentation/http/business.routes.js';
import { categoryRouter } from './modules/Category/presentation/http/category.routes.js';
import { menuRouter } from './modules/Menu/presentation/http/menu.routes.js';
import { productRouter } from './modules/Product/presentation/http/product.routes.js';
import { productOptionRouter } from './modules/Product/presentation/http/product-option.routes.js';
import { comboOptionRouter } from './modules/Product/presentation/http/combo-option.routes.js';
import { globalOptionRouter } from './modules/Product/presentation/http/global-option.routes.js';
import { createComboRouter } from './modules/Product/presentation/http/create-combo.route.js';
import {
  ownerOrderCatalogRouter,
  publicBusinessRouter,
} from './modules/Business/presentation/http/public-business.routes.js';
import { storeVisitRouter } from './modules/Business/presentation/http/store-visit.routes.js';
import { auth } from './libs/auth';
import { errorHandler } from './shared/errors/error-handler.js';
import { customerRouter } from './modules/Customer/presentation/http/customer.routes.js';
import { customerDiscountRouter } from './modules/CustomerDiscount/presentation/http/customer-discount.routes.js';
import { discountRouter } from './modules/Discount/presentation/http/discount.routes.js';
import {
  orderRouter,
  publicOrderRouter,
  publicOrderTrackingRouter,
} from './modules/orders/presentation/http/order.routes.js';
import { paymentCardRouter } from './modules/Business/presentation/http/payment-card.routes.js';
import { inventoryRouter } from './modules/inventory/presentation/http/inventory.routes.js';
import { orderEventsRouter } from './modules/orders/presentation/http/order-events.routes.js';
import { requestLogger, requestLoggerErrorHandler } from './shared/config/http/request-logger.js';
import { salesRouter } from './modules/dashboard/presentation/http/sales.routes.js';
import { achievementsRouter } from './modules/achievements/presentation/http/achievements.routes.js';
import { businessSettingsRouter } from './modules/Business/presentation/http/business-settings.routes.js';
import { accountRouter } from './modules/Account/presentation/http/account.routes.js';
import { menuImportRouter } from './modules/MenuImport/presentation/http/menu-import.routes.js';
import { env, trustedOrigins } from './shared/config/env.js';
import { trustedOriginGuard } from './shared/config/security/origin-guard.js';
import { PasswordRecoveryRateLimiter } from './modules/auth/presentation/http/passwordRecoveryRateLimiter.js';
import { analyticsRouter } from './modules/analytics/presentation/http/analytics.routes.js';
import {
  deliverySettingsRouter,
  publicDeliveryRouter,
} from './modules/delivery/presentation/http/delivery-settings.routes.js';
import {
  deliveryDispatchRouter,
  publicDeliveryDispatchRouter,
} from './modules/delivery/presentation/http/delivery-dispatch.routes.js';
import {
  loyaltyRouter,
  publicLoyaltyRouter,
} from './modules/loyalty/presentation/http/loyalty.routes.js';
import { hoursRouter, publicOrderingRouter } from './modules/hours/presentation/http/hours.routes.js';
import {
  publicTablesRouter,
  tablesRouter,
} from './modules/tables/presentation/http/tables.routes.js';
import {
  googleReviewRouter,
  googleReviewTrackingRouter,
} from './modules/GoogleReviews/presentation/http/google-review.routes.js';
import {
  feedbackRouter,
  publicFeedbackRouter,
} from './modules/feedback/presentation/http/feedback.routes.js';

export const CORS_PREFLIGHT_MAX_AGE_SECONDS = 600;

export function createApp() {
  const app = express();
  // Render terminates TLS in its load balancer and forwards the client address.
  // Trust only that single proxy hop in deployed environments so request.ip
  // does not collapse every visitor into the load balancer's address.
  app.set('trust proxy', env.PEDILO_ENV === 'local' ? false : 1);
  const betterAuthRateLimiter = new PasswordRecoveryRateLimiter();

  app.use(queryMetricsMiddleware);
  app.use(requestLogger);

  app.use(
    cors({
      origin: trustedOrigins,
      credentials: true,
      // El navegador guarda el permiso previo (OPTIONS) 10 minutos. Sin esto Chrome lo guarda
      // 5 segundos, y casi cada POST/PATCH del panel y del checkout pagaba un viaje extra.
      maxAge: CORS_PREFLIGHT_MAX_AGE_SECONDS,
    }),
  );
  app.use(helmet());
  app.use(trustedOriginGuard);

  // Handler crudo de better-auth. Debe ir ANTES de express.json().
  app.use(
    '/api/auth',
    betterAuthRateLimiter.middleware(60, 15 * 60 * 1000, (request) => request.ip ?? 'unknown'),
  );
  // get-session se pide en cada navegación del panel: se sirve desde Redis cuando es posible.
  app.get('/api/auth/get-session', getSessionCache);
  app.all('/api/auth/*', toNodeHandler(auth));

  // A partir de aquí sí podemos parsear JSON para el resto de rutas.
  app.use(express.json());

  app.use('/r', googleReviewTrackingRouter);

  // Tu API hexagonal, construida sobre los casos de uso.
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/account', accountRouter);
  // Debe ir antes de businessRouter porque ese router contiene GET /:id.
  app.use('/api/v1/businesses', ownerOrderCatalogRouter);
  app.use('/api/v1/businesses', businessSettingsRouter);
  app.use('/api/v1/businesses', deliverySettingsRouter);
  app.use('/api/v1/businesses', deliveryDispatchRouter);
  app.use('/api/v1/businesses', loyaltyRouter);
  app.use('/api/v1/businesses', tablesRouter);
  app.use('/api/v1/businesses', hoursRouter);
  app.use('/api/v1/businesses', paymentCardRouter);
  app.use('/api/v1/businesses', storeVisitRouter);
  app.use('/api/v1/businesses', googleReviewRouter);
  // Opiniones de clientes: antes de businessRouter (tiene GET /:id).
  app.use('/api/v1/businesses', feedbackRouter);
  // Public menu checkout must be reachable without a restaurant session.
  app.use('/api/v1/businesses', publicOrderRouter);
  app.use('/api/v1/businesses', menuImportRouter);
  // Must precede businessRouter: that router has a generic GET /:id route.
  app.use('/api/v1/businesses', globalOptionRouter);
  app.use('/api/v1/businesses', businessRouter);
  app.use('/api/v1/businesses', categoryRouter);
  app.use('/api/v1/businesses', menuRouter);
  app.use('/api/v1/businesses', productRouter);
  app.use('/api/v1/businesses', createComboRouter);
  app.use('/api/v1/businesses', productOptionRouter);
  app.use('/api/v1/businesses', comboOptionRouter);
  app.use('/api/v1/businesses', customerRouter);
  app.use('/api/v1/businesses', customerDiscountRouter);
  app.use('/api/v1/businesses', discountRouter);
  app.use('/api/v1/businesses', orderRouter);
  app.use('/api/v1/businesses', inventoryRouter);
  app.use('/api/orders', orderEventsRouter);
  app.use('/api/v1/public', publicDeliveryRouter);
  app.use('/api/v1/public', publicDeliveryDispatchRouter);
  app.use('/api/v1/public', publicLoyaltyRouter);
  app.use('/api/v1/public', publicOrderTrackingRouter);
  app.use('/api/v1/public', publicFeedbackRouter);
  app.use('/api/v1/public', publicTablesRouter);
  app.use('/api/v1/public', publicBusinessRouter);
  app.use('/api/v1/public', publicOrderingRouter);
  app.use('/api/v1/dashboard', salesRouter);
  app.use('/api/v1/dashboard', achievementsRouter);
  app.use('/api/v1/analytics', analyticsRouter);

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  app.use(requestLoggerErrorHandler);
  app.use(errorHandler);

  return app;
}
