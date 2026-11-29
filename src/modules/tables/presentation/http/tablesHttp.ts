import type { Response } from 'express';
import { AppError } from '@/shared/errors/app-error.js';
import type { TableRecord } from '../../application/ports/TableRepository.js';
import type {
  PastTableSession,
  TableDayAccount,
  TableDaySummary,
  TableSessionSummary,
  TableWithSession,
} from '../../application/ports/TableServiceRepository.js';
import type { TableDayRange } from '../../domain/tableDay.js';
import type {
  MoveRequestRecord,
  PendingApproval,
  TableCallRecord,
} from '../../application/ports/TableActivityRepository.js';
import type { TableWithActivity } from '../../application/useCases/tableActivityUseCases.js';

export type TableDTO = {
  id: string;
  number: number;
  capacity: number;
  qrToken: string;
  qrRotatedAt: string | null;
  createdAt: string;
};

export type TableSessionDTO = {
  id: string;
  openedAt: string;
  pendingApprovalCount: number;
  inKitchenCount: number;
  acceptedCount: number;
  acceptedTotal: number;
  lastActivityAt: string;
  /** "Cuenta antigua sin cerrar". */
  stale: boolean;
};

export function toTableDTO(table: TableRecord): TableDTO {
  return {
    id: table.id,
    number: table.number,
    capacity: table.capacity,
    qrToken: table.qrToken,
    qrRotatedAt: table.qrRotatedAt?.toISOString() ?? null,
    createdAt: table.createdAt.toISOString(),
  };
}

export function toSessionDTO(session: TableSessionSummary): TableSessionDTO {
  return {
    ...session,
    openedAt: session.openedAt.toISOString(),
    lastActivityAt: session.lastActivityAt.toISOString(),
  };
}

export function toPastSessionDTO(session: PastTableSession) {
  return {
    ...session,
    openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt.toISOString(),
  };
}

export function toTableWithSessionDTO(table: TableWithSession) {
  return {
    ...toTableDTO(table),
    session: table.session ? toSessionDTO(table.session) : null,
    ...(table.today ? { today: table.today } : {}),
  };
}

function toDayAccountDTO(account: TableDayAccount) {
  return {
    ...account,
    openedAt: account.openedAt.toISOString(),
    closedAt: account.closedAt ? account.closedAt.toISOString() : null,
  };
}

export function toDaySummaryDTO(result: {
  range: TableDayRange;
  timezone: string;
  summary: TableDaySummary;
}) {
  const { range, timezone, summary } = result;
  return {
    date: range.date,
    isToday: range.isToday,
    timezone,
    from: range.start.toISOString(),
    to: range.end.toISOString(),
    accountsCount: summary.accountsCount,
    revenue: summary.revenue,
    openTotal: summary.openTotal,
    accounts: summary.accounts.map(toDayAccountDTO),
  };
}

export function sendValidationError(response: Response, error: { flatten(): unknown }): void {
  response.status(400).json({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Revisa los datos e intenta de nuevo.',
      details: error.flatten(),
    },
  });
}

/** Errores de dominio con su estado; lo inesperado se registra sin datos sensibles. */
export function sendError(response: Response, error: unknown, operation: string): void {
  if (error instanceof AppError) {
    const details = 'details' in error ? (error as { details?: unknown }).details : undefined;
    const retryAfter = (details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
    if (typeof retryAfter === 'number') response.setHeader('Retry-After', String(retryAfter));
    response.status(error.statusCode).json({
      error: { code: error.code, message: error.message, ...(details ? { details } : {}) },
    });
    return;
  }
  // Errores de otros módulos (pedidos) que ya traen estado y código públicos.
  const candidate = error as { statusCode?: unknown; code?: unknown; message?: unknown } | null;
  if (
    candidate &&
    typeof candidate.statusCode === 'number' &&
    candidate.statusCode >= 400 &&
    candidate.statusCode < 500 &&
    typeof candidate.code === 'string'
  ) {
    response.status(candidate.statusCode).json({
      error: { code: candidate.code, message: String(candidate.message ?? '') },
    });
    return;
  }
  console.error(
    JSON.stringify({
      type: 'tables_error',
      operation,
      error: error instanceof Error ? { name: error.name } : { name: 'UnknownError' },
    }),
  );
  response.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'Algo salió mal. Intenta de nuevo.' },
  });
}

/** Respuestas con tokens o datos de cuentas: nunca en cachés. */
export function noStore(response: Response) {
  response.setHeader('Cache-Control', 'no-store');
}

export function toCallDTO(call: TableCallRecord) {
  return {
    id: call.id,
    tableId: call.tableId,
    tableNumber: call.tableNumber,
    type: call.type,
    status: call.status,
    createdAt: call.createdAt.toISOString(),
    attendedAt: call.attendedAt?.toISOString() ?? null,
  };
}

export function toMoveRequestDTO(request: MoveRequestRecord) {
  return {
    id: request.id,
    fromTableId: request.fromTableId,
    fromTableNumber: request.fromTableNumber,
    toTableId: request.toTableId,
    toTableNumber: request.toTableNumber,
    toTableCapacity: request.toTableCapacity,
    partySize: request.partySize,
    status: request.status,
    createdAt: request.createdAt.toISOString(),
    decidedAt: request.decidedAt?.toISOString() ?? null,
  };
}

export function toTableWithActivityDTO(table: TableWithActivity) {
  return {
    ...toTableWithSessionDTO(table),
    calls: table.calls.map(toCallDTO),
    moveRequests: table.moveRequests.map(toMoveRequestDTO),
  };
}

export function toPendingApprovalDTO(approval: PendingApproval) {
  return { ...approval, createdAt: approval.createdAt.toISOString() };
}
