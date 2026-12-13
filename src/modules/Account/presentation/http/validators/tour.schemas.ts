import { z } from 'zod';
import { TOUR_IDS } from '@/modules/auth/application/ports/TourProgressRepository.js';

export const tourParamsSchema = z.object({ tour: z.enum(TOUR_IDS) }).strict();

export const completeTourSchema = z
  .object({
    version: z.number().int().min(1).max(1000),
  })
  .strict();
