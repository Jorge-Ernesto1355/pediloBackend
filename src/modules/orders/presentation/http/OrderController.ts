import { Request, Response } from 'express';
import { performance } from 'node:perf_hooks';
import { CreateOrder } from '../../application/useCases/CreateOrder.js';
import { CreateRestaurantOrder } from '../../application/useCases/CreateRestaurantOrder.js';
import { GetOrder } from '../../application/useCases/GetOrder.js';
import { ListOrders } from '../../application/useCases/ListOrders.js';
import { UpdateOrderStatus } from '../../application/useCases/UpdateOrderStatus.js';
import { UpdateOrder } from '../../application/useCases/UpdateOrder.js';
import type {
  ApproveTableOrder,
  RejectTableOrder,
} from '../../application/useCases/DecideTableOrder.js';
import type { CountOrdersByStatus } from '../../application/useCases/CountOrdersByStatus.js';
import type { HandOverOrder } from '../../application/useCases/HandOverOrder.js';
import type { OrderStatusTimings } from '../../application/ports/OrderRepository.js';
import {
  businessIdSchema,
  createOrderSchema,
  createRestaurantOrderSchema,
  orderIdSchema,
  orderListSchema,
  orderStatusCountsSchema,
  orderStatusSchema,
  rejectOrderSchema,
  updateOrderSchema,
} from './order.schemas.js';
import { PUBLIC_IDEMPOTENCY_KEY_PATTERN } from '../../domain/publicOrderKeys.js';
import { placedAtFromAge } from '../../domain/placedAt.js';

export class OrderController {
  constructor(
    private readonly createOrder: CreateOrder,
    private readonly createRestaurantOrder: CreateRestaurantOrder,
    private readonly getOrder: GetOrder,
    private readonly listOrders: ListOrders,
    private readonly updateOrderStatus: UpdateOrderStatus,
    private readonly updateOrder: UpdateOrder,
    private readonly approveTableOrder: ApproveTableOrder,
    private readonly rejectTableOrder: RejectTableOrder,
    private readonly handOverOrder: HandOverOrder,
    private readonly countOrdersByStatus: CountOrdersByStatus,
  ) {}
  handOver = (req: Request, res: Response) => {
    const params = orderIdSchema.safeParse(req.params);
    if (!params.success) return bad(res, params.error);
    return this.handOverOrder
      .execute(
        req.user!.id,
        params.data.orderId,
        placedAtFromAge(req.get('X-Change-Age-Ms'), new Date()),
      )
      .then((order) => res.json({ order: order.toJSON() }))
      .catch((error) => handle(res, error));
  };
  approve = (req: Request, res: Response) => {
    const params = orderIdSchema.safeParse(req.params);
    if (!params.success) return bad(res, params.error);
    return this.approveTableOrder
      .execute(req.user!.id, params.data.orderId)
      .then((order) => res.json({ order }))
      .catch((error) => handle(res, error));
  };
  reject = (req: Request, res: Response) => {
    const params = orderIdSchema.safeParse(req.params);
    const body = rejectOrderSchema.safeParse(req.body ?? {});
    if (!params.success) return bad(res, params.error);
    if (!body.success) return bad(res, body.error);
    return this.rejectTableOrder
      .execute(req.user!.id, params.data.orderId, body.data.reason ?? null)
      .then((order) => res.json({ order }))
      .catch((error) => handle(res, error));
  };
  create = (req: Request, res: Response) => {
    const params = businessIdSchema.safeParse(req.params);
    const body = createOrderSchema.safeParse(req.body);
    if (!params.success) return bad(res, params.error);
    if (!body.success) return bad(res, body.error);
    // Llave del navegador del cliente: reintentar el envío nunca duplica el pedido.
    const rawIdempotencyKey = req.get('Idempotency-Key');
    const idempotencyKey =
      rawIdempotencyKey && PUBLIC_IDEMPOTENCY_KEY_PATTERN.test(rawIdempotencyKey)
        ? rawIdempotencyKey
        : undefined;
    return this.createOrder
      .execute(params.data.businessId, {
        ...body.data,
        paymentMethod:
          body.data.paymentMethod ??
          (body.data.payment_method === 'transfer'
            ? 'TRANSFER'
            : body.data.payment_method === 'cash'
              ? 'CASH'
              : undefined),
      }, idempotencyKey)
      .then((order) => res.status(201).json({ order: order.toJSON() }))
      .catch((error) => handle(res, error));
  };
  createRestaurant = (req: Request, res: Response) => {
    const params = businessIdSchema.safeParse(req.params);
    const body = createRestaurantOrderSchema.safeParse(req.body);
    if (!params.success) return bad(res, params.error);
    if (!body.success) return bad(res, body.error);
    const rawIdempotencyKey = req.get('Idempotency-Key');
    const idempotencyKey =
      rawIdempotencyKey && /^[A-Za-z0-9_-]{16,128}$/.test(rawIdempotencyKey)
        ? rawIdempotencyKey
        : undefined;
    return this.createRestaurantOrder
      .execute(
        req.user!.id,
        params.data.businessId,
        {
          customer: {
            name: body.data.customerName ?? null,
            phone: body.data.customerPhone ?? null,
          },
          items: body.data.items,
          fulfillmentType: body.data.fulfillmentType,
          notes: body.data.notes,
          loyaltyRewardId: body.data.loyaltyRewardId,
          tableId: body.data.tableId,
          packagingWaived: body.data.packagingWaived,
          placedAt: placedAtFromAge(req.get('X-Order-Age-Ms'), new Date()),
        },
        idempotencyKey,
      )
      .then((order) => res.status(201).json({ order: order.toJSON() }))
      .catch((error) => handle(res, error));
  };
  statusCounts = (req: Request, res: Response) => {
    const params = businessIdSchema.safeParse(req.params);
    const query = orderStatusCountsSchema.safeParse(req.query);
    if (!params.success) return bad(res, params.error);
    if (!query.success) return bad(res, query.error);
    return this.countOrdersByStatus
      .execute(req.user!.id, { businessId: params.data.businessId, ...query.data })
      .then((counts) => res.json({ counts }))
      .catch((error) => handle(res, error));
  };
  get = (req: Request, res: Response) => {
    const params = orderIdSchema.safeParse(req.params);
    if (!params.success) return bad(res, params.error);
    return this.getOrder
      .execute(req.user!.id, params.data.orderId)
      .then((order) => res.json({ order: order.toJSON() }))
      .catch((error) => handle(res, error));
  };
  list = (req: Request, res: Response) => {
    const params = businessIdSchema.safeParse(req.params);
    const query = orderListSchema.safeParse(req.query);
    if (!params.success) return bad(res, params.error);
    if (!query.success) return bad(res, query.error);
    return this.listOrders
      .execute(req.user!.id, { businessId: params.data.businessId, ...query.data })
      .then(({ orders, total, entries }) =>
        res.json({
          orders: query.data.summary
            ? orders.map((order) => {
                const data = order.toJSON();
                return {
                  orderNumber: data.orderNumber,
                  customerName: data.customerName,
                  total: data.total,
                  status: data.status,
                };
              })
            : orders.map((order) => order.toJSON()),
          page: query.data.page,
          limit: query.data.limit,
          total,
          ...(entries ? { entries } : {}),
        }),
      )
      .catch((error) => handle(res, error));
  };
  updateStatus = (req: Request, res: Response) => {
    const validationStartedAt = performance.now();
    const params = orderIdSchema.safeParse(req.params);
    const body = orderStatusSchema.safeParse(req.body);
    const timings: OrderStatusTimings = {
      authMs: res.locals.orderStatusAuthMs as number | undefined,
      validationMs: performance.now() - validationStartedAt,
    };
    if (!params.success) return bad(res, params.error);
    if (!body.success) return bad(res, body.error);
    const startedAt = performance.now();
    const sendTimings = () => {
      timings.totalMs = performance.now() - startedAt;
      res.locals.orderStatusTimings = timings;
      res.setHeader(
        'Server-Timing',
        Object.entries(timings)
          .filter(([, value]) => typeof value === 'number')
          .map(([name, value]) => `${name};dur=${Number(value).toFixed(2)}`)
          .join(', '),
      );
    };
    return this.updateOrderStatus
      .execute(req.user!.id, params.data.orderId, body.data.status, timings, {
        cancelReason: body.data.reason ?? null,
        // Movido sin internet en la cocina: el historial queda con la hora del movimiento.
        changedAt: placedAtFromAge(req.get('X-Change-Age-Ms'), new Date()),
      })
      .then((order) => {
        sendTimings();
        return res.json({ order });
      })
      .catch((error) => {
        sendTimings();
        return handle(res, error);
      });
  };
  update = (req: Request, res: Response) => {
    const params = orderIdSchema.safeParse(req.params);
    const body = updateOrderSchema.safeParse(req.body);
    if (!params.success) return bad(res, params.error);
    if (!body.success) return bad(res, body.error);
    return this.updateOrder
      .execute(req.user!.id, params.data.orderId, body.data)
      .then((order) => res.json({ order: order.toJSON() }))
      .catch((error) => handle(res, error));
  };
}
function bad(res: Response, error: { flatten(): unknown }) {
  return res.status(400).json({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: error.flatten(),
    },
  });
}
function handle(res: Response, error: unknown) {
  console.log(error);
  const status =
    error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 500;
  const code =
    error && typeof error === 'object' && 'code' in error ? String(error.code) : 'INTERNAL_ERROR';
  const message =
    error && typeof error === 'object' && 'statusCode' in error
      ? error instanceof Error
        ? error.message
        : 'Unexpected error'
      : 'Unexpected error';
  const details =
    error && typeof error === 'object' && 'details' in error ? error.details : undefined;
  return res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}
