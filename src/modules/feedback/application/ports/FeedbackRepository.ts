import type { FeedbackIssue } from '../../domain/orderFeedback.js';

export interface RateableOrder {
  orderId: string;
  businessId: string;
  status: string;
  fulfillmentType: string;
  createdAt: Date;
  hasFeedback: boolean;
}

export interface NewFeedback {
  businessId: string;
  orderId: string;
  rating: number;
  issues: FeedbackIssue[];
  comment: string | null;
}

export interface FeedbackRange {
  start: Date;
  end: Date;
}

export interface FeedbackAggregate {
  count: number;
  ratingSum: number;
  /** Cuántas opiniones hubo de 1, 2, 3, 4 y 5 estrellas (índice 0 = 1 estrella). */
  distribution: [number, number, number, number, number];
  issues: Array<{ issue: FeedbackIssue; count: number }>;
}

export interface FeedbackEntry {
  id: string;
  rating: number;
  issues: FeedbackIssue[];
  comment: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  order: {
    id: string;
    orderNumber: number;
    fulfillmentType: string;
    total: number;
    createdAt: Date;
    items: Array<{ name: string; quantity: number }>;
  };
  customer: { name: string | null; phone: string | null };
}

export type FeedbackListView = 'attention' | 'recent';

export interface FeedbackRepository {
  findRateableOrder(trackingToken: string): Promise<RateableOrder | null>;
  /** false si el pedido ya tenía opinión (dos envíos a la vez: solo uno se guarda). */
  create(feedback: NewFeedback): Promise<boolean>;
  findBusinessForUser(userId: string): Promise<{ id: string; timezone: string } | null>;
  aggregate(businessId: string, range: FeedbackRange): Promise<FeedbackAggregate>;
  /** Opiniones bajas que el restaurante no ha atendido (de cualquier fecha). */
  countNeedingAttention(businessId: string): Promise<number>;
  list(
    businessId: string,
    options: { view: FeedbackListView; range?: FeedbackRange; limit: number },
  ): Promise<FeedbackEntry[]>;
  /** false si la opinión no existe o no es de este negocio. */
  resolve(businessId: string, feedbackId: string, userId: string, now: Date): Promise<boolean>;
}
