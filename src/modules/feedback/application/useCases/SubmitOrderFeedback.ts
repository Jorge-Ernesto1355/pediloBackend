import { isWellFormedToken } from '@/modules/delivery/domain/deliveryTokens.js';
import { OrderNotFoundError } from '@/modules/orders/domain/errors/OrderErrors.js';
import {
  canRateOrder,
  FeedbackAlreadySentError,
  FeedbackNotAllowedError,
  type FeedbackIssue,
} from '../../domain/orderFeedback.js';
import type { FeedbackRepository } from '../ports/FeedbackRepository.js';

export interface SubmitOrderFeedbackInput {
  rating: number;
  issues: FeedbackIssue[];
  comment: string | null;
}

/** El cliente califica su pedido con la llave de seguimiento que recibió al enviarlo. */
export class SubmitOrderFeedback {
  constructor(private readonly repository: FeedbackRepository) {}

  async execute(token: string, input: SubmitOrderFeedbackInput, now = new Date()) {
    // Misma respuesta para una llave mal formada o desconocida.
    if (!isWellFormedToken(token)) throw new OrderNotFoundError();
    const order = await this.repository.findRateableOrder(token);
    if (!order) throw new OrderNotFoundError();
    if (order.hasFeedback) throw new FeedbackAlreadySentError();
    if (!canRateOrder(order, now)) throw new FeedbackNotAllowedError();

    // Lo que falló solo aplica a una opinión que no fue perfecta.
    const issues = input.rating === 5 ? [] : [...new Set(input.issues)];
    const comment = input.comment?.trim() || null;
    const created = await this.repository.create({
      businessId: order.businessId,
      orderId: order.orderId,
      rating: input.rating,
      issues,
      comment,
    });
    if (!created) throw new FeedbackAlreadySentError();
    return { rating: input.rating };
  }
}
