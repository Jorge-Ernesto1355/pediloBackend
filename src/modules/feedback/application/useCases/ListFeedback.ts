import { getBusinessPeriodRange } from '@/shared/time/business-period.js';
import { FeedbackBusinessAccessError } from '../../domain/orderFeedback.js';
import type { FeedbackListView, FeedbackRepository } from '../ports/FeedbackRepository.js';
import type { FeedbackPeriod } from './GetFeedbackSummary.js';

const LIMIT = 20;

/**
 * "attention": opiniones bajas sin atender, de cualquier fecha (no se pierden al cambiar de
 * periodo). "recent": las más nuevas del periodo.
 */
export class ListFeedback {
  constructor(private readonly repository: FeedbackRepository) {}

  async execute(userId: string, view: FeedbackListView, period: FeedbackPeriod, now = new Date()) {
    const business = await this.repository.findBusinessForUser(userId);
    if (!business) throw new FeedbackBusinessAccessError();
    const range =
      view === 'recent' ? getBusinessPeriodRange(period, business.timezone, now) : undefined;
    const entries = await this.repository.list(business.id, { view, range, limit: LIMIT });
    return entries.map((entry) => ({
      id: entry.id,
      rating: entry.rating,
      issues: entry.issues,
      comment: entry.comment,
      created_at: entry.createdAt.toISOString(),
      resolved_at: entry.resolvedAt?.toISOString() ?? null,
      order: {
        id: entry.order.id,
        order_number: entry.order.orderNumber,
        fulfillment_type: entry.order.fulfillmentType,
        total: entry.order.total,
        created_at: entry.order.createdAt.toISOString(),
        items: entry.order.items,
      },
      customer: entry.customer,
    }));
  }
}
