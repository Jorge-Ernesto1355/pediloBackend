import type { Request, Response } from 'express';
import { AppError } from '@/shared/errors/app-error.js';
import type { WeeklyShifts } from '../../domain/openingHours.js';
import type {
  CloseOrderingNow,
  GetOrderingHours,
  OrderingHoursView,
  ReopenOrdering,
  SetPublicMenuEnabled,
  UpdateOrderingHours,
} from '../../application/useCases/hoursUseCases.js';
import { orderingHoursSchema, publicMenuSchema } from './hours.schemas.js';

export interface HoursUseCases {
  get: GetOrderingHours;
  update: UpdateOrderingHours;
  closeNow: CloseOrderingNow;
  reopen: ReopenOrdering;
  setPublicMenu: SetPublicMenuEnabled;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function toHoursDTO(view: OrderingHoursView) {
  return {
    timezone: view.timezone,
    week: view.week,
    lastOrderMinutes: view.lastOrderMinutes,
    manualClosed: view.manualClosed,
    closedUntil: iso(view.closedUntil),
    status: {
      open: view.status.open,
      acceptingOrders: view.status.acceptingOrders,
      reason: view.status.reason,
      closesAt: iso(view.status.closesAt),
      ordersUntil: iso(view.status.ordersUntil),
      nextOpenAt: iso(view.status.nextOpenAt),
    },
    message: view.message,
    publicMenuEnabled: view.publicMenuEnabled,
  };
}

function sendError(response: Response, error: unknown) {
  if (error instanceof AppError) {
    response.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  console.error(
    JSON.stringify({
      type: 'hours_error',
      error: error instanceof Error ? { name: error.name } : { name: 'UnknownError' },
    }),
  );
  response
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'Algo salió mal. Intenta de nuevo.' } });
}

export class HoursController {
  constructor(private readonly useCases: HoursUseCases) {}

  get = (request: Request, response: Response): void => {
    response.setHeader('Cache-Control', 'no-store');
    this.useCases.get
      .execute(request.user!.id)
      .then((view) => response.json({ hours: toHoursDTO(view) }))
      .catch((error: unknown) => sendError(response, error));
  };

  update = (request: Request, response: Response): void => {
    const body = orderingHoursSchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: body.error.issues[0]?.message ?? 'Revisa el horario e intenta de nuevo.',
          details: body.error.flatten(),
        },
      });
      return;
    }
    this.useCases.update
      .execute(request.user!.id, {
        week: body.data.week as WeeklyShifts,
        lastOrderMinutes: body.data.lastOrderMinutes,
      })
      .then((view) => response.json({ hours: toHoursDTO(view) }))
      .catch((error: unknown) => sendError(response, error));
  };

  closeNow = (request: Request, response: Response): void => {
    this.useCases.closeNow
      .execute(request.user!.id)
      .then((view) => response.json({ hours: toHoursDTO(view) }))
      .catch((error: unknown) => sendError(response, error));
  };

  reopen = (request: Request, response: Response): void => {
    this.useCases.reopen
      .execute(request.user!.id)
      .then((view) => response.json({ hours: toHoursDTO(view) }))
      .catch((error: unknown) => sendError(response, error));
  };

  setPublicMenu = (request: Request, response: Response): void => {
    const body = publicMenuSchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Indica si el menú público está activo.' },
      });
      return;
    }
    this.useCases.setPublicMenu
      .execute(request.user!.id, body.data.enabled)
      .then((view) => response.json({ hours: toHoursDTO(view) }))
      .catch((error: unknown) => sendError(response, error));
  };
}
