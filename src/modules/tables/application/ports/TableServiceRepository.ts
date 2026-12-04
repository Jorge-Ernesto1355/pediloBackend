import type { CreateOrderDTO } from '@/modules/orders/application/dto/OrderDTO.js';
import type { Order } from '@/modules/orders/domain/entities/Order.js';
import type { TableRecord } from './TableRepository.js';

/** Resumen de la cuenta abierta de una mesa. Solo los pedidos aceptados suman al total. */
export type TableSessionSummary = {
  id: string;
  openedAt: Date;
  /** Pedidos por QR esperando al mesero. */
  pendingApprovalCount: number;
  /** Pedidos aceptados todavía en cocina (Pendiente o En preparación). */
  inKitchenCount: number;
  acceptedCount: number;
  acceptedTotal: number;
  /** Último movimiento de la cuenta (apertura o pedido más reciente). */
  lastActivityAt: Date;
  /** "Cuenta antigua sin cerrar": quedó abierta mucho tiempo después del cierre. */
  stale: boolean;
  /** "Mesa libre: verificar": la abrió un pedido del QR y el personal aún no la confirma. */
  needsVerification: boolean;
};

/** Lo que lleva la mesa hoy: cuántas cuentas abrió y cuánto se cobró (solo cuentas cerradas). */
export type TableDayTotals = { accountsCount: number; revenue: number };

export type TableWithSession = TableRecord & {
  session: TableSessionSummary | null;
  /** Solo en el listado de mesas (tarjeta de la cuadrícula). */
  today?: TableDayTotals;
};

/** Una cuenta ya cerrada de la mesa (historial). */
export type PastTableSession = {
  id: string;
  openedAt: Date;
  closedAt: Date;
  /** Quién cerró la cuenta (cobró o la unió a otra mesa). */
  closedByName: string | null;
  /** Pedidos aceptados (los que se cobraron) y su total. */
  acceptedCount: number;
  acceptedTotal: number;
  /** Rechazados o cancelados: se muestran pero no suman. */
  discardedCount: number;
  /** El mesero unió esta cuenta a la de otra mesa (sus pedidos están allá). */
  mergedIntoTableNumber: number | null;
  /** La cuenta llegó completa desde otra mesa ("Cambiar de mesa" → toda la cuenta). */
  movedFromTableNumber: number | null;
};

/** Una cuenta del resumen del día: de qué hora a qué hora, y cuánto se cobró. */
export type TableDayAccount = Omit<PastTableSession, 'closedAt'> & {
  /** null mientras la cuenta sigue abierta. */
  closedAt: Date | null;
  open: boolean;
};

/** Resumen de una mesa en un día: las cuentas que abrieron ese día, de la más temprana a la última. */
export type TableDaySummary = {
  accounts: TableDayAccount[];
  /** Cuántas veces estuvo ocupada (cuentas abiertas ese día, aún abiertas o ya cerradas). */
  accountsCount: number;
  /** Dinero cobrado: solo pedidos aceptados de cuentas ya cerradas. */
  revenue: number;
  /** Lo que lleva la cuenta que sigue abierta (todavía no es dinero cobrado). */
  openTotal: number;
};

export type PastTableSessionsPage = {
  sessions: PastTableSession[];
  /** Para "Cargar más"; null si ya no hay más cuentas. */
  nextCursor: string | null;
};

/** Mesa resuelta desde el token de su QR (vista pública del comensal). */
export type PublicTable = {
  tableId: string;
  businessId: string;
  number: number;
  capacity: number;
  business: { name: string; slug: string; logoUrl: string | null };
};

export type DinerSessionRecord = {
  id: string;
  businessId: string;
  tableId: string;
  tableSessionId: string | null;
  /** Estado de la cuenta a la que está ligado (null si todavía no pide). */
  tableSessionStatus: 'OPEN' | 'CLOSED' | null;
  revokedAt: Date | null;
  lastSeenAt: Date;
  /** Mesa actual de la sesión (cambia si el comensal se cambia de mesa). */
  table: { number: number; qrToken: string; active: boolean };
  /** El comensal pasó a otra mesa alguna vez (él mismo o el mesero). */
  hasMoved: boolean;
};

/** Lo que ve el comensal de sus propios pedidos (nunca los de otros comensales). */
export type DinerOrder = {
  id: string;
  orderNumber: number;
  status: string;
  total: number;
  createdAt: Date;
  rejectedReason: string | null;
  /** true si lo canceló el restaurante (p. ej. lo quitó de la cuenta), no el propio comensal. */
  cancelledByStaff: boolean;
  cancelledReason: string | null;
  items: { name: string; quantity: number }[];
};

export interface TableServiceRepository {
  listWithSessions(businessId: string): Promise<TableWithSession[]>;
  findWithSession(businessId: string, tableId: string): Promise<TableWithSession | null>;
  /** Abre la cuenta (o devuelve la abierta). null si la mesa no existe o es de otro restaurante. */
  openSession(
    businessId: string,
    tableId: string,
    now: Date,
    userId?: string,
  ): Promise<TableSessionSummary | null>;
  /**
   * Cierra la cuenta abierta (lanza TableSessionHasActiveOrdersError si hay pedidos por aceptar
   * o en cocina, y TableSessionNotOpenError si no hay cuenta). Invalida a sus comensales.
   */
  closeSession(businessId: string, tableId: string, userId: string, now: Date): Promise<boolean>;
  /**
   * Cuentas cerradas de la mesa, de la más reciente a la más vieja, por páginas.
   * null si la mesa no existe o es de otro restaurante.
   */
  listPastSessions(
    businessId: string,
    tableId: string,
    page: { cursor?: string; limit: number },
  ): Promise<PastTableSessionsPage | null>;

  /** Zona horaria del restaurante (la que usa para definir "hoy"). */
  businessTimezone(businessId: string): Promise<string>;
  /** Cuentas que abrieron dentro de [start, end). null si la mesa no existe. */
  daySummary(
    businessId: string,
    tableId: string,
    range: { start: Date; end: Date },
  ): Promise<TableDaySummary | null>;

  findPublicTable(qrToken: string): Promise<PublicTable | null>;
  findDinerSession(tokenHash: string): Promise<DinerSessionRecord | null>;
  createDinerSession(input: {
    businessId: string;
    tableId: string;
    tokenHash: string;
    now: Date;
  }): Promise<{ id: string }>;
  touchDinerSession(id: string, now: Date): Promise<void>;
  /** El personal confirma que hay comensales en la mesa (quita "Mesa libre: verificar"). */
  verifySession(businessId: string, tableId: string, userId: string, now: Date): Promise<boolean>;
  /** Ajuste "El mesero debe activar la mesa". */
  tableSettings(businessId: string): Promise<{ activationRequired: boolean }>;
  updateTableSettings(
    businessId: string,
    settings: { activationRequired: boolean },
  ): Promise<{ activationRequired: boolean }>;
  /** Si la mesa tiene una cuenta abierta (para la página del comensal). */
  hasOpenSession(tableId: string): Promise<boolean>;
  listDinerOrders(dinerSessionId: string): Promise<DinerOrder[]>;
}

/** Puerto hacia el módulo de pedidos (lo implementa PrismaOrderRepository). */
export interface TableOrderCreator {
  createForTable(
    businessId: string,
    table: { tableId: string; dinerSessionId: string },
    input: CreateOrderDTO,
    idempotencyKey?: string,
  ): Promise<Order>;
  cancelByDiner(dinerSessionId: string, orderId: string): Promise<{ status: string }>;
  businessesWithPendingApprovals(): Promise<string[]>;
  rejectPendingApprovals(businessId: string, reason: string, now: Date): Promise<unknown[]>;
}
