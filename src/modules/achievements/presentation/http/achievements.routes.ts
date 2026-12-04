import { Router } from 'express';
import { prisma } from '@/libs/prisma.js';
import { createRequireAuth } from '@/shared/config/authentication/auth.middleware.js';
import { authProvider } from '@/modules/auth/presentation/http/auth.dependencies.js';
import { GetAchievements } from '../../application/useCases/GetAchievements.js';
import { MarkAchievementsSeen } from '../../application/useCases/MarkAchievementsSeen.js';
import { PrismaAchievementsRepository } from '../../infrastructure/persistence/PrismaAchievementsRepository.js';
import { AchievementsController } from './AchievementsController.js';

const repository = new PrismaAchievementsRepository(prisma);
const controller = new AchievementsController(
  new GetAchievements(repository),
  new MarkAchievementsSeen(repository),
);
const requireAuth = createRequireAuth(authProvider);

export const achievementsRouter = Router();
achievementsRouter.get('/achievements', requireAuth, controller.get);
achievementsRouter.post('/achievements/seen', requireAuth, controller.markSeen);
