import { z } from 'zod';

export const markSeenBodySchema = z.object({
  keys: z.array(z.string().trim().min(1).max(60)).min(1).max(100),
});
