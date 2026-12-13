import { Router } from 'express';
import { prisma } from '@/libs/prisma.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import {
  byIp,
  byTokenParam,
  loyaltyRateLimit as publicRateLimit,
} from '@/modules/loyalty/presentation/http/loyaltyRateLimit.js';
import { SubmitOrderFeedback } from '../../application/useCases/SubmitOrderFeedback.js';
import { GetFeedbackSummary } from '../../application/useCases/GetFeedbackSummary.js';
import { ListFeedback } from '../../application/useCases/ListFeedback.js';
import { ResolveFeedback } from '../../application/useCases/ResolveFeedback.js';
import { PrismaFeedbackRepository } from '../../infrastructure/persistence/PrismaFeedbackRepository.js';
import { FeedbackController } from './FeedbackController.js';

const repository = new PrismaFeedbackRepository(prisma);
const controller = new FeedbackController(
  new SubmitOrderFeedback(repository),
  new GetFeedbackSummary(repository),
  new ListFeedback(repository),
  new ResolveFeedback(repository),
);
const requireAuth = createRequireAuth(authProvider);

/** Público, montado en /api/v1/public: una opinión por pedido; el límite frena abusos. */
export const publicFeedbackRouter = Router();
publicFeedbackRouter.post(
  '/orders/track/:token/feedback',
  publicRateLimit(30, 60_000, byIp),
  publicRateLimit(5, 60_000, byTokenParam),
  controller.submit,
);

/** Panel del restaurante, montado en /api/v1/businesses (antes del GET /:id genérico). */
export const feedbackRouter = Router();
feedbackRouter.get('/feedback/summary', requireAuth, controller.summary);
feedbackRouter.get('/feedback', requireAuth, controller.list);
feedbackRouter.post('/feedback/:feedbackId/resolve', requireAuth, controller.resolve);
