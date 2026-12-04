import type { NextFunction, Request, Response } from 'express';
import type { GetAchievements } from '../../application/useCases/GetAchievements.js';
import type { MarkAchievementsSeen } from '../../application/useCases/MarkAchievementsSeen.js';
import { markSeenBodySchema } from './achievements.schemas.js';

export class AchievementsController {
  constructor(
    private readonly getAchievements: GetAchievements,
    private readonly markAchievementsSeen: MarkAchievementsSeen,
  ) {}

  get = (request: Request, response: Response, next: NextFunction): void => {
    void this.getAchievements
      .execute(request.user!.id)
      .then((achievements) => {
        response.setHeader('Cache-Control', 'private, no-store');
        response.json(achievements);
      })
      .catch(next);
  };

  markSeen = (request: Request, response: Response, next: NextFunction): void => {
    const body = markSeenBodySchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' },
      });
      return;
    }
    void this.markAchievementsSeen
      .execute(request.user!.id, body.data.keys)
      .then(() => response.status(204).end())
      .catch(next);
  };
}
