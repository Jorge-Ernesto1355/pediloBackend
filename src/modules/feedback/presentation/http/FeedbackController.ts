import type { NextFunction, Request, Response } from 'express';
import { AppError } from '@/shared/errors/app-error.js';
import type { SubmitOrderFeedback } from '../../application/useCases/SubmitOrderFeedback.js';
import type { GetFeedbackSummary } from '../../application/useCases/GetFeedbackSummary.js';
import type { ListFeedback } from '../../application/useCases/ListFeedback.js';
import type { ResolveFeedback } from '../../application/useCases/ResolveFeedback.js';
import {
  feedbackIdSchema,
  feedbackListQuerySchema,
  feedbackSummaryQuerySchema,
  feedbackTokenSchema,
  submitFeedbackSchema,
} from './feedback.schemas.js';

function invalid(response: Response, code: string, message: string) {
  response.status(400).json({ error: { code, message } });
}

function handle(response: Response, next: NextFunction) {
  return (error: unknown) => {
    if (error instanceof AppError) {
      response.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
      return;
    }
    next(error);
  };
}

export class FeedbackController {
  constructor(
    private readonly submitFeedback: SubmitOrderFeedback,
    private readonly getSummary: GetFeedbackSummary,
    private readonly listFeedback: ListFeedback,
    private readonly resolveFeedback: ResolveFeedback,
  ) {}

  /** Público: el cliente califica su pedido con su llave de seguimiento. */
  submit = (request: Request, response: Response, next: NextFunction): void => {
    response.setHeader('Cache-Control', 'no-store');
    const params = feedbackTokenSchema.safeParse(request.params);
    if (!params.success) {
      response.status(404).json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' } });
      return;
    }
    const body = submitFeedbackSchema.safeParse(request.body);
    if (!body.success) return invalid(response, 'INVALID_FEEDBACK', 'Revisa tu calificación.');
    this.submitFeedback
      .execute(params.data.token, {
        rating: body.data.rating,
        issues: body.data.issues,
        comment: body.data.comment ?? null,
      })
      .then((feedback) => response.status(201).json({ feedback }))
      .catch(handle(response, next));
  };

  summary = (request: Request, response: Response, next: NextFunction): void => {
    const query = feedbackSummaryQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(response, 'INVALID_PERIOD', 'El periodo no es válido.');
    this.getSummary
      .execute(request.user!.id, query.data.period)
      .then((data) => response.json({ data }))
      .catch(handle(response, next));
  };

  list = (request: Request, response: Response, next: NextFunction): void => {
    const query = feedbackListQuerySchema.safeParse(request.query);
    if (!query.success) return invalid(response, 'INVALID_QUERY', 'La consulta no es válida.');
    this.listFeedback
      .execute(request.user!.id, query.data.view, query.data.period)
      .then((data) => response.json({ data }))
      .catch(handle(response, next));
  };

  resolve = (request: Request, response: Response, next: NextFunction): void => {
    const params = feedbackIdSchema.safeParse(request.params);
    if (!params.success) {
      response
        .status(404)
        .json({ error: { code: 'FEEDBACK_NOT_FOUND', message: 'Feedback not found' } });
      return;
    }
    this.resolveFeedback
      .execute(request.user!.id, params.data.feedbackId)
      .then((data) => response.json({ data }))
      .catch(handle(response, next));
  };
}
