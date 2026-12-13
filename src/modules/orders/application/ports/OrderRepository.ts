import { Order, OrderStatus } from '../../domain/entities/Order.js';
import type { OrderTrackingRecord } from '../../domain/orderTracking.js';
import { CreateOrderDTO, ListOrdersDTO, OrderStatusCountsDTO, UpdateOrderDTO } from '../dto/OrderDTO.js';

export type OrderStatusUpdate = {
  id: string;
  businessId: string;
  orderNumber: number;
  status: OrderStatus;
  updatedAt: Date;
  statusRevision: number;
  /** Tarjeta de lealtad al finalizar: sello automático o si se puede dar a mano. */
  loyalty?: OrderStatusLoyalty | null;
};

export type OrderStatusLoyalty = {
  mode: 'MANUAL' | 'AUTO';
  /** Sello dado en esta misma transacción (modo automático). */
  stamped: {
    customerFirstName: string | null;
    stampsCount: number;
    stampsRequired: number;
    /** El sello completó la tarjeta y generó un premio. */
    completed: boolean;
    rewardLabel: string | null;
  } | null;
  /** Modo manual: el pedido cumple las reglas para "Dar sello". */
  eligible: boolean;
};

export type OrderStatusTimings = {
  authMs?: number;
  validationMs?: number;
  lookupMs?: number;
  updateMs?: number;
  historyMs?: number;
  transactionMs?: number;
  eventQueueMs?: number;
  totalMs?: number;
};

/** Cuenta de mesa que agrupa varios pedidos (rondas) en una sola tarjeta de la comanda. */
export type OrderListTableSession = {
  id: string;
  tableId: string;
  tableNumber: number;
  open: boolean;
  openedAt: Date;
};

/**
 * Una tarjeta de la comanda: un pedido suelto, o una cuenta de mesa con todas sus rondas.
 * Solo se devuelve con `groupTables`. Las rondas van en orden cronológico.
 */
export type OrderListEntry =
  | { type: 'order'; orderId: string }
  | { type: 'table'; session: OrderListTableSession; orderIds: string[] };

export interface OrderStatusChangeOptions {
  /** Solo al cancelar: motivo opcional (máx. 200), lo ve el comensal de una mesa. */
  cancelReason?: string | null;
  /**
   * Cambio hecho sin internet en la cocina: cuándo se hizo (ver placedAtFromAge). El historial
   * queda con esta hora, nunca antes del cambio anterior.
   */
  changedAt?: Date;
}

export interface OrderRepository {
  /** Menú público. Con `idempotencyKey` un reintento devuelve el mismo pedido, sin duplicarlo. */
  create(businessId: string, input: CreateOrderDTO, idempotencyKey?: string): Promise<Order>;
  getEventsRestaurantId(ownerUserId: string): Promise<string | null>;
  createForRestaurant(
    ownerUserId: string,
    businessId: string,
    input: CreateOrderDTO,
    idempotencyKey?: string,
  ): Promise<Order>;
  getById(ownerUserId: string, orderId: string): Promise<Order | null>;
  /**
   * Con `groupTables` devuelve además `entries` (una por pedido suelto o por cuenta de mesa) y
   * `total` cuenta tarjetas, no pedidos; `orders` trae todos los pedidos de la página.
   */
  /**
   * Conteo por estado (y el total sin filtro de estado, en `ALL`) con los mismos filtros y la
   * misma regla de tarjetas que `list`: una sola consulta para todas las pestañas.
   */
  statusCounts(
    ownerUserId: string,
    input: OrderStatusCountsDTO,
  ): Promise<Record<OrderStatus | 'ALL', number>>;
  list(
    ownerUserId: string,
    input: ListOrdersDTO,
  ): Promise<{ orders: Order[]; total: number; entries?: OrderListEntry[] }>;
  /**
   * Cambio de estado desde la comanda o el detalle de una mesa. Al cancelar registra quién,
   * cuándo y el motivo opcional. En una cuenta de mesa abierta también se puede cancelar un
   * pedido "Listo" (el mesero lo quita de la cuenta); con la cuenta cerrada, ya no.
   */
  updateStatus(
    ownerUserId: string,
    orderId: string,
    status: OrderStatus,
    timings?: OrderStatusTimings,
    options?: OrderStatusChangeOptions,
  ): Promise<OrderStatusUpdate | null>;
  update(ownerUserId: string, orderId: string, input: UpdateOrderDTO): Promise<Order>;
  /**
   * Pedido de un comensal desde el QR de una mesa: sin cliente ni registro, nace en
   * PENDING_APPROVAL y no llega a cocina hasta que el mesero lo acepta.
   */
  createForTable(
    businessId: string,
    table: { tableId: string; dinerSessionId: string },
    input: CreateOrderDTO,
    idempotencyKey?: string,
  ): Promise<Order>;
  /** Restaurantes con pedidos por QR esperando al mesero (para el barrido al cerrar). */
  businessesWithPendingApprovals(): Promise<string[]>;
  /**
   * El restaurante cerró: los pedidos por QR que nadie aceptó pasan a REJECTED con el motivo
   * dado, para que nadie los acepte horas después. Devuelve los cambios (aviso en vivo).
   */
  rejectPendingApprovals(
    businessId: string,
    reason: string,
    now: Date,
  ): Promise<OrderStatusUpdate[]>;
  /** El comensal cancela su propio pedido mientras sigue en PENDING_APPROVAL. */
  cancelByDiner(dinerSessionId: string, orderId: string): Promise<OrderStatusUpdate>;
  /**
   * PENDING_APPROVAL → PENDING (entra a cocina, al final de Entrando). Registra quién y cuándo.
   * Solicitudes del menú público y del QR de mesa por igual.
   */
  approve(ownerUserId: string, orderId: string): Promise<OrderStatusUpdate | null>;
  /**
   * Tablero de cocina, "Entregar pedido": marca un pedido READY (no a domicilio) como
   * entregado. El estado no cambia. Idempotente: entregarlo otra vez devuelve el mismo pedido.
   */
  /** `handedOverAt`: entregado sin internet, con la hora en que se entregó. */
  handOver(ownerUserId: string, orderId: string, handedOverAt?: Date): Promise<Order | null>;
  /** Seguimiento del cliente del menú público por su llave (null si no existe). */
  findTracking(token: string, now?: Date): Promise<OrderTrackingRecord | null>;
  /**
   * PENDING_APPROVAL → REJECTED con motivo opcional. Registra quién y cuándo, y le devuelve al
   * cliente el premio de lealtad y el descuento que había usado en el pedido.
   */
  reject(
    ownerUserId: string,
    orderId: string,
    reason: string | null,
  ): Promise<OrderStatusUpdate | null>;
}
