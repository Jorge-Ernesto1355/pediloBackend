import { AppError } from '@/shared/errors/app-error.js';

// Opinión privada del cliente sobre su pedido. La deja desde el seguimiento del menú público,
// con la misma llave con la que sigue su solicitud, una vez que el pedido ya está listo (o
// entregado, si es a domicilio). Solo la ve el restaurante: sirve para arreglar algo antes de
// que termine en una reseña pública.

export const FEEDBACK_ISSUES = [
  'SLOW',
  'COLD',
  'MISSING_ITEM',
  'WRONG_ITEM',
  'TASTE',
  'PORTION',
  'PACKAGING',
  'SERVICE',
] as const;
export type FeedbackIssue = (typeof FEEDBACK_ISSUES)[number];

export const FEEDBACK_COMMENT_MAX = 280;
/** Hasta cuándo se puede opinar sobre un pedido (después ya no se recuerda bien). */
export const FEEDBACK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** De 1 a 3 estrellas la opinión pide atención del restaurante. */
export const LOW_RATING_MAX = 3;

type FinishableOrder = { status: string; fulfillmentType: string };

/** Igual que lealtad: a domicilio cuando se entrega; en local o para llevar cuando está listo. */
export function isOrderFinished(order: FinishableOrder): boolean {
  return order.fulfillmentType === 'DELIVERY'
    ? order.status === 'DELIVERED'
    : order.status === 'READY';
}

export function canRateOrder(
  order: FinishableOrder & { createdAt: Date; hasFeedback: boolean },
  now: Date,
): boolean {
  return (
    !order.hasFeedback &&
    isOrderFinished(order) &&
    now.getTime() - order.createdAt.getTime() <= FEEDBACK_WINDOW_MS
  );
}

export class FeedbackNotAllowedError extends AppError {
  constructor() {
    super('This order cannot be rated right now', 409, 'FEEDBACK_NOT_ALLOWED');
  }
}

export class FeedbackAlreadySentError extends AppError {
  constructor() {
    super('This order was already rated', 409, 'FEEDBACK_ALREADY_SENT');
  }
}

export class FeedbackNotFoundError extends AppError {
  constructor() {
    super('Feedback not found', 404, 'FEEDBACK_NOT_FOUND');
  }
}

export class FeedbackBusinessAccessError extends AppError {
  constructor() {
    super('Business not found or access denied', 403, 'BUSINESS_ACCESS_DENIED');
  }
}
