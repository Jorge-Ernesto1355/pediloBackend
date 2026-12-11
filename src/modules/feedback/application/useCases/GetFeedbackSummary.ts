import { getBusinessPeriodRange } from '@/shared/time/business-period.js';
import { FeedbackBusinessAccessError } from '../../domain/orderFeedback.js';
import type { FeedbackRepository } from '../ports/FeedbackRepository.js';

export type FeedbackPeriod = 'today' | '7d' | '30d' | 'thisMonth';

/** Resumen del periodo para el panel: promedio, reparto de estrellas y lo que más se repite. */
export class GetFeedbackSummary {
  constructor(private readonly repository: FeedbackRepository) {}

  async execute(userId: string, period: FeedbackPeriod, now = new Date()) {
    const business = await this.repository.findBusinessForUser(userId);
    if (!business) throw new FeedbackBusinessAccessError();

    const current = getBusinessPeriodRange(period, business.timezone, now);
    const end = current.end.getTime() > now.getTime() ? now : current.end;
    const length = end.getTime() - current.start.getTime();
    // Periodo anterior del mismo largo, justo antes: "hoy" contra ayer a esta hora, etc.
    const previous = { start: new Date(current.start.getTime() - length), end: current.start };

    const [inPeriod, beforePeriod, needsAttention] = await Promise.all([
      this.repository.aggregate(business.id, { start: current.start, end }),
      this.repository.aggregate(business.id, previous),
      this.repository.countNeedingAttention(business.id),
    ]);

    return {
      period,
      count: inPeriod.count,
      average: average(inPeriod.ratingSum, inPeriod.count),
      distribution: inPeriod.distribution,
      issues: inPeriod.issues,
      previous: { count: beforePeriod.count, average: average(beforePeriod.ratingSum, beforePeriod.count) },
      needs_attention: needsAttention,
      meta: { timezone: business.timezone, generated_at: now.toISOString() },
    };
  }
}

function average(sum: number, count: number): number | null {
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}
