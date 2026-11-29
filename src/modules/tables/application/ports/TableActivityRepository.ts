export type TableCallType = 'WAITER' | 'BILL';

export type TableCallRecord = {
  id: string;
  tableId: string;
  tableNumber: number;
  type: TableCallType;
  status: 'PENDING' | 'ATTENDED';
  createdAt: Date;
  attendedAt: Date | null;
};

export type MoveRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type MoveRequestRecord = {
  id: string;
  fromTableId: string;
  fromTableNumber: number;
  toTableId: string;
  toTableNumber: number;
  toTableCapacity: number;
  partySize: number;
  status: MoveRequestStatus;
  createdAt: Date;
  decidedAt: Date | null;
};

/** Mesa a la que el comensal se puede cambiar (sin ids: se elige por número). */
export type MoveOption = { number: number; capacity: number; occupied: boolean };

export type MoveTarget = {
  id: string;
  number: number;
  capacity: number;
  qrToken: string;
  occupied: boolean;
};

export type DinerMoveSummary = {
  fromTableId: string;
  toTable: { id: string; number: number; capacity: number; qrToken: string };
  orderIds: string[];
  originClosed: boolean;
};

export interface TableActivityRepository {
  /**
   * Llama al mesero o pide la cuenta. Si ya hay una llamada pendiente del mismo tipo en la
   * mesa, la devuelve (created: false). Lanza TableCallCooldownError si se llamó hace menos de
   * `cooldownSeconds`.
   */
  requestCall(input: {
    businessId: string;
    tableId: string;
    dinerSessionId: string;
    tableSessionId: string | null;
    type: TableCallType;
    cooldownSeconds: number;
    now: Date;
  }): Promise<{ call: TableCallRecord; created: boolean }>;
  pendingCallsForTable(tableId: string): Promise<TableCallRecord[]>;
  /** Pendientes del restaurante, de la más antigua a la más nueva. */
  pendingCalls(businessId: string): Promise<TableCallRecord[]>;
  /** null si no existe o es de otro restaurante. Atender dos veces no falla. */
  attendCall(
    businessId: string,
    callId: string,
    userId: string,
    now: Date,
  ): Promise<TableCallRecord | null>;

  moveOptions(businessId: string, fromTableId: string, partySize: number): Promise<MoveOption[]>;
  findMoveTarget(businessId: string, tableNumber: number): Promise<MoveTarget | null>;
  /** Cambio inmediato a una mesa libre (lanza TableNotFreeError si se ocupó). */
  moveDinerToFreeTable(input: {
    businessId: string;
    dinerSessionId: string;
    fromTableId: string;
    toTableId: string;
    now: Date;
  }): Promise<DinerMoveSummary>;
  /** Lanza MoveRequestPendingError si el comensal ya tiene una pendiente. */
  createMoveRequest(input: {
    businessId: string;
    fromTableId: string;
    toTableId: string;
    dinerSessionId: string;
    partySize: number;
    now: Date;
  }): Promise<MoveRequestRecord>;
  latestMoveRequest(dinerSessionId: string, since: Date): Promise<MoveRequestRecord | null>;
  cancelMoveRequest(dinerSessionId: string, requestId: string, now: Date): Promise<void>;
  pendingMoveRequests(businessId: string): Promise<MoveRequestRecord[]>;
  /**
   * Aprobar mueve al comensal (y su parte de la cuenta) a la mesa destino en una transacción.
   * Si el comensal ya no está en la mesa de origen, la solicitud se cancela (stale: true).
   */
  decideMoveRequest(input: {
    businessId: string;
    requestId: string;
    approve: boolean;
    userId: string;
    now: Date;
  }): Promise<{ request: MoveRequestRecord; move: DinerMoveSummary | null; stale: boolean } | null>;

  /** El mesero mueve la cuenta (completa, unida o parcial) en una transacción. */
  staffMove(input: {
    businessId: string;
    fromTableId: string;
    toTableId: string;
    mode: StaffMoveMode;
    orderIds: string[];
    dinerSessionIds: string[];
    userId: string;
    reason: string | null;
    now: Date;
  }): Promise<StaffMoveSummary>;
  /** Pedidos por QR esperando al mesero, del más antiguo al más nuevo. */
  pendingApprovals(businessId: string): Promise<PendingApproval[]>;
}

export type StaffMoveMode = 'FULL' | 'MERGE' | 'PARTIAL';

export type StaffMoveSummary = {
  fromTableId: string;
  toTable: { id: string; number: number; capacity: number };
  orderIds: string[];
  originClosed: boolean;
};

/** Pedido por QR esperando al mesero (para las alertas del panel). */
export type PendingApproval = {
  orderId: string;
  orderNumber: number;
  tableId: string;
  tableNumber: number;
  total: number;
  itemCount: number;
  createdAt: Date;
};

/** Aviso en vivo al panel (adaptador del hub SSE de pedidos). */
export interface TableEvents {
  tablesUpdated(
    businessId: string,
    reason: 'call' | 'move' | 'move_request' | 'closed',
    tableIds: string[],
  ): void;
}
