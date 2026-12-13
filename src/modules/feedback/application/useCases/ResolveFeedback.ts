import { FeedbackBusinessAccessError, FeedbackNotFoundError } from '../../domain/orderFeedback.js';
import type { FeedbackRepository } from '../ports/FeedbackRepository.js';

/** El restaurante ya atendió una opinión (p. ej. le escribió al cliente): sale de pendientes. */
export class ResolveFeedback {
  constructor(private readonly repository: FeedbackRepository) {}

  async execute(userId: string, feedbackId: string, now = new Date()) {
    const business = await this.repository.findBusinessForUser(userId);
    if (!business) throw new FeedbackBusinessAccessError();
    const resolved = await this.repository.resolve(business.id, feedbackId, userId, now);
    if (!resolved) throw new FeedbackNotFoundError();
    return { id: feedbackId, resolved_at: now.toISOString() };
  }
}
