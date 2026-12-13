import type { Request, Response } from 'express';
import type { Order } from '@/modules/orders/domain/entities/Order.js';
import { DINER_SESSION_HEADER } from '../../domain/dinerTokens.js';
import type { DinerOrder, PublicTable } from '../../application/ports/TableServiceRepository.js';
import { TABLE_ORDER_LIMITS } from '../../domain/tableOrderLimits.js';
import type {
  CancelDinerOrder,
  CreateDinerOrder,
  GetPublicTable,
  StartDinerSession,
} from '../../application/useCases/tableServiceUseCases.js';
import type {
  CancelMoveRequest,
  GetDinerStatus,
  GetMoveOptions,
  MoveDiner,
  RequestTableCall,
} from '../../application/useCases/tableActivityUseCases.js';
import type {
  MoveRequestRecord,
  TableCallRecord,
} from '../../application/ports/TableActivityRepository.js';
import {
  dinerMoveBodySchema,
  dinerMoveRequestParamsSchema,
  moveOptionsQuerySchema,
  tableCallBodySchema,
  dinerOrderParamsSchema,
  dinerOrderSchema,
  dinerSessionBodySchema,
  qrTokenParamsSchema,
} from './tables.schemas.js';
import { noStore, sendError, sendValidationError } from './tablesHttp.js';
import { toOrderingDTO } from '@/modules/hours/presentation/http/orderingDTO.js';

export interface PublicTableUseCases {
  getTable: GetPublicTable;
  startSession: StartDinerSession;
  status: GetDinerStatus;
  createOrder: CreateDinerOrder;
  cancelOrder: CancelDinerOrder;
  requestCall: RequestTableCall;
  moveOptions: GetMoveOptions;
  move: MoveDiner;
  cancelMoveRequest: CancelMoveRequest;
  /** Estado de apertura del restaurante (para que la página muestre abierto o cerrado). */
  ordering: (businessId: string) => Promise<OrderingDTO>;
  /** "El mesero debe activar la mesa": si aplica y si la mesa ya tiene cuenta abierta. */
  activation: (
    businessId: string,
    tableId: string,
  ) => Promise<{ required: boolean; active: boolean }>;
}

type OrderingDTO = ReturnType<typeof toOrderingDTO>;

/** El comensal solo ve el tipo y la hora de las llamadas pendientes de su mesa. */
function toDinerCallDTO(call: TableCallRecord) {
  return { type: call.type, createdAt: call.createdAt.toISOString() };
}

function toDinerMoveRequestDTO(request: MoveRequestRecord) {
  return {
    id: request.id,
    toTableNumber: request.toTableNumber,
    partySize: request.partySize,
    status: request.status,
    createdAt: request.createdAt.toISOString(),
    decidedAt: request.decidedAt?.toISOString() ?? null,
  };
}

/** Lo mínimo para pintar la página de la mesa. Nunca ids internos. */
function toPublicTableDTO(table: PublicTable) {
  return {
    table: { number: table.number, capacity: table.capacity },
    business: table.business,
  };
}

function toDinerOrderDTO(order: DinerOrder) {
  return { ...order, createdAt: order.createdAt.toISOString() };
}

function toCreatedOrderDTO(order: Order) {
  const data = order.toJSON();
  return {
    id: data.id,
    orderNumber: data.orderNumber,
    status: data.status,
    total: data.total,
    createdAt: data.createdAt.toISOString(),
    rejectedReason: null,
    cancelledByStaff: false,
    cancelledReason: null,
    items: data.items.map((item) => ({ name: item.productName, quantity: item.quantity })),
  };
}

function idempotencyKeyOf(request: Request) {
  const raw = request.get('Idempotency-Key');
  return raw && /^[A-Za-z0-9_-]{16,128}$/.test(raw) ? raw : undefined;
}

export class PublicTablesController {
  constructor(private readonly useCases: PublicTableUseCases) {}

  getTable = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.getTable
      .execute(params.data.token)
      .then(async (table) =>
        response.json({
          ...toPublicTableDTO(table),
          ordering: await this.useCases.ordering(table.businessId),
          activation: await this.useCases.activation(table.businessId, table.tableId),
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'public_get_table'));
  };

  startSession = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    const body = dinerSessionBodySchema.safeParse(request.body ?? {});
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.startSession
      .execute(params.data.token, body.data.dinerToken)
      .then(async ({ table, dinerToken, movedTo }) =>
        response.json({
          ...toPublicTableDTO(table),
          ordering: await this.useCases.ordering(table.businessId),
          activation: await this.useCases.activation(table.businessId, table.tableId),
          dinerToken,
          // Dejó esta mesa: la página lo manda a su mesa actual.
          movedTo: movedTo ?? null,
          // La página del comensal usa el mismo máximo que valida el servidor.
          limits: { maxPendingPerDiner: TABLE_ORDER_LIMITS.maxPendingPerDiner },
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'public_start_session'));
  };

  listOrders = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.status
      .execute(params.data.token, request.get(DINER_SESSION_HEADER))
      .then(async ({ businessId, tableId, orders, calls, moveRequest }) =>
        response.json({
          ordering: await this.useCases.ordering(businessId),
          activation: await this.useCases.activation(businessId, tableId),
          orders: orders.map(toDinerOrderDTO),
          calls: calls.map(toDinerCallDTO),
          moveRequest: moveRequest ? toDinerMoveRequestDTO(moveRequest) : null,
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'public_list_orders'));
  };

  createOrder = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    const body = dinerOrderSchema.safeParse(request.body);
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.createOrder
      .execute(
        params.data.token,
        request.get(DINER_SESSION_HEADER),
        body.data,
        idempotencyKeyOf(request),
      )
      .then((order) => response.status(201).json({ order: toCreatedOrderDTO(order) }))
      .catch((error: unknown) => sendError(response, error, 'public_create_order'));
  };

  cancelOrder = (request: Request, response: Response): void => {
    const params = dinerOrderParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.cancelOrder
      .execute(params.data.token, request.get(DINER_SESSION_HEADER), params.data.orderId)
      .then(() => response.status(204).end())
      .catch((error: unknown) => sendError(response, error, 'public_cancel_order'));
  };

  requestCall = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    const body = tableCallBodySchema.safeParse(request.body);
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.requestCall
      .execute(params.data.token, request.get(DINER_SESSION_HEADER), body.data.type)
      .then(({ call, created, cooldownSeconds }) =>
        response.status(created ? 201 : 200).json({
          call: toDinerCallDTO(call),
          created,
          cooldownSeconds,
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'public_request_call'));
  };

  moveOptions = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    const query = moveOptionsQuerySchema.safeParse(request.query);
    if (!params.success) return sendValidationError(response, params.error);
    if (!query.success) return sendValidationError(response, query.error);
    noStore(response);
    this.useCases.moveOptions
      .execute(params.data.token, request.get(DINER_SESSION_HEADER), query.data.partySize)
      .then((tables) => response.json({ tables }))
      .catch((error: unknown) => sendError(response, error, 'public_move_options'));
  };

  move = (request: Request, response: Response): void => {
    const params = qrTokenParamsSchema.safeParse(request.params);
    const body = dinerMoveBodySchema.safeParse(request.body);
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.move
      .execute(params.data.token, request.get(DINER_SESSION_HEADER), body.data)
      .then((outcome) =>
        outcome.status === 'MOVED'
          ? response.json(outcome)
          : response
              .status(202)
              .json({ status: outcome.status, request: toDinerMoveRequestDTO(outcome.request) }),
      )
      .catch((error: unknown) => sendError(response, error, 'public_move'));
  };

  cancelMoveRequest = (request: Request, response: Response): void => {
    const params = dinerMoveRequestParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.cancelMoveRequest
      .execute(params.data.token, request.get(DINER_SESSION_HEADER), params.data.requestId)
      .then(() => response.status(204).end())
      .catch((error: unknown) => sendError(response, error, 'public_cancel_move_request'));
  };
}
