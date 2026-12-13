import { z } from 'zod';
import { FEEDBACK_COMMENT_MAX, FEEDBACK_ISSUES } from '../../domain/orderFeedback.js';

export const submitFeedbackSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    issues: z.array(z.enum(FEEDBACK_ISSUES)).max(FEEDBACK_ISSUES.length).default([]),
    comment: z.string().trim().max(FEEDBACK_COMMENT_MAX).nullish(),
  })
  .strict();

export const feedbackTokenSchema = z.object({ token: z.string().trim().min(1).max(64) }).strict();

export const feedbackPeriodSchema = z.enum(['today', '7d', '30d', 'thisMonth']).default('today');

export const feedbackSummaryQuerySchema = z.object({ period: feedbackPeriodSchema });

export const feedbackListQuerySchema = z.object({
  view: z.enum(['attention', 'recent']).default('attention'),
  period: feedbackPeriodSchema,
});

export const feedbackIdSchema = z.object({ feedbackId: z.string().trim().min(1).max(40) });
