import { isStaleSession } from '../../domain/staleSessions.js';
import type { OrderingGate, RejectPendingWhenClosed } from './closingUseCases.js';
import {
  MoveRequestNotFoundError,
  TableCallNotFoundError,
  TableCapacityExceededError,
  TableMoveSameTableError,
  TableNotFoundError,
} from '../../domain/errors/TableErrors.js';
import { TABLE_CALL_LIMITS, TABLE_MOVE_LIMITS } from '../../domain/tableOrderLimits.js';
import type { TableRepository } from '../ports/TableRepository.js';
import type {
  DinerOrder,
  TableServiceRepository,
  TableWithSession,
} from '../ports/TableServiceRepository.js';
import type {
  MoveOption,
  MoveRequestRecord,
  PendingApproval,
  StaffMoveMode,
  StaffMoveSummary,
  TableActivityRepository,
  TableCallRecord,
  TableCallType,
  TableEvents,
} from '../ports/TableActivityRepository.js';
import { publicTable, requireDiner } from './tableServiceUseCases.js';
import { ownerBusinessId, systemClock, type Clock } from './tableUseCases.js';

export type TableWithActivity = TableWithSession & {
  calls: TableCallRecord[];
  moveRequests: MoveRequestRecord[];
};

function attachActivity(
  tables: TableWithSession[],
  calls: TableCallRecord[],
  requests: MoveRequestRecord[],
): TableWithActivity[] {
  return tables.map((table) => ({
    ...table,
    calls: calls.filter((call) => call.tableId === table.id),
    moveRequests: requests.filter(
      (request) => request.fromTableId === table.id || request.toTableId === table.id,
    ),
  }));
}

// ── Panel ───────────────────────────────────────────────────────────────────────────

/** Marca las cuentas olvidadas ("cuenta antigua sin cerrar") según el horario actual. */
async function markStale(
  tables: TableWithSession[],
  businessId: string,
  hours: OrderingGate | undefined,
  now: Date,
): Promise<TableWithSession[]> {
  if (!tables.some((table) => table.session)) return tables;
  const view = hours ? await hours.statusFor(businessId) : null;
  const restaurantOpen = view ? view.status.open : true;
  return tables.map((table) =>
    table.session
      ? {
          ...table,
          session: { ...table.session, stale: isStaleSession(table.session, restaurantOpen, now) },
        }
      : table,
  );
}

/** Mesas con su cuenta, llamadas pendientes y solicitudes de cambio. */
export class ListTablesWithActivity {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly hours?: OrderingGate,
    private readonly clock: Clock = () => new Date(),
  ) {}

  async execute(ownerUserId: string): Promise<TableWithActivity[]> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const [tables, calls, requests] = await Promise.all([
      this.service.listWithSessions(businessId),
      this.activity.pendingCalls(businessId),
      this.activity.pendingMoveRequests(businessId),
    ]);
    return attachActivity(
      await markStale(tables, businessId, this.hours, this.clock()),
      calls,
      requests,
    );
  }
}

export class GetTableWithActivity {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly hours?: OrderingGate,
    private readonly clock: Clock = () => new Date(),
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<TableWithActivity> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const [table, calls, requests] = await Promise.all([
      this.service.findWithSession(businessId, tableId),
      this.activity.pendingCalls(businessId),
      this.activity.pendingMoveRequests(businessId),
    ]);
    if (!table) throw new TableNotFoundError();
    const [marked] = await markStale([table], businessId, this.hours, this.clock());
    return attachActivity([marked!], calls, requests)[0]!;
  }
}

/** Llamadas pendientes del restaurante, de la más antigua a la más nueva. */
export class ListPendingCalls {
  constructor(
    private readonly tables: TableRepository,
    private readonly activity: TableActivityRepository,
  ) {}

  async execute(ownerUserId: string): Promise<TableCallRecord[]> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    return this.activity.pendingCalls(businessId);
  }
}

/** "Atendida": cierra la llamada registrando quién y cuándo. */
export class AttendTableCall {
  constructor(
    private readonly tables: TableRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, callId: string): Promise<TableCallRecord> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const call = await this.activity.attendCall(businessId, callId, ownerUserId, this.clock());
    if (!call) throw new TableCallNotFoundError();
    this.events.tablesUpdated(businessId, 'call', [call.tableId]);
    return call;
  }
}

/** El mesero aprueba o rechaza que un comensal se pase a una mesa ocupada. */
export class DecideMoveRequest {
  constructor(
    private readonly tables: TableRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, requestId: string, approve: boolean) {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const outcome = await this.activity.decideMoveRequest({
      businessId,
      requestId,
      approve,
      userId: ownerUserId,
      now: this.clock(),
    });
    if (!outcome) throw new MoveRequestNotFoundError();
    this.events.tablesUpdated(businessId, outcome.move ? 'move' : 'move_request', [
      outcome.request.fromTableId,
      outcome.request.toTableId,
    ]);
    return outcome;
  }
}

/** Todo lo que espera al mesero en el restaurante, del más antiguo al más nuevo. */
export class GetTableAlerts {
  constructor(
    private readonly tables: TableRepository,
    private readonly activity: TableActivityRepository,
    /** Revisión al consultar: si ya cerró, lo pendiente se rechaza antes de mostrarlo. */
    private readonly closing?: RejectPendingWhenClosed,
  ) {}

  async execute(ownerUserId: string): Promise<{
    calls: TableCallRecord[];
    pendingApprovals: PendingApproval[];
    moveRequests: MoveRequestRecord[];
  }> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    if (this.closing) await this.closing.forBusiness(businessId);
    const [calls, pendingApprovals, moveRequests] = await Promise.all([
      this.activity.pendingCalls(businessId),
      this.activity.pendingApprovals(businessId),
      this.activity.pendingMoveRequests(businessId),
    ]);
    return { calls, pendingApprovals, moveRequests };
  }
}

export type StaffMoveInput = {
  toTableId: string;
  mode: StaffMoveMode;
  orderIds: string[];
  dinerSessionIds: string[];
  /** Personas que se mueven (para revisar la capacidad de la mesa destino). */
  partySize: number;
  /** El mesero confirmó mover aunque no alcance la capacidad. */
  force: boolean;
  reason: string | null;
};

/**
 * "Cambiar de mesa" del mesero: cuenta completa, unir cuentas o solo algunos pedidos o
 * comensales. Si la mesa destino no alcanza, responde con la advertencia y solo procede si el
 * mesero lo fuerza explícitamente.
 */
export class StaffMoveTable {
  constructor(
    private readonly tables: TableRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    ownerUserId: string,
    fromTableId: string,
    input: StaffMoveInput,
  ): Promise<StaffMoveSummary> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    if (fromTableId === input.toTableId) throw new TableMoveSameTableError();
    const target = await this.tables.findById(businessId, input.toTableId);
    if (!target) throw new TableNotFoundError();
    if (!input.force && target.capacity < input.partySize)
      throw new TableCapacityExceededError(target.capacity, input.partySize);
    const result = await this.activity.staffMove({
      businessId,
      fromTableId,
      toTableId: input.toTableId,
      mode: input.mode,
      orderIds: input.mode === 'PARTIAL' ? input.orderIds : [],
      dinerSessionIds: input.mode === 'PARTIAL' ? input.dinerSessionIds : [],
      userId: ownerUserId,
      reason: input.reason,
      now: this.clock(),
    });
    this.events.tablesUpdated(businessId, 'move', [fromTableId, input.toTableId]);
    return result;
  }
}

// ── Comensal (público, sin registro) ───────────────────────────────────────────────

/** "Llamar al mesero" o "Pedir la cuenta". Llamar de nuevo no duplica el aviso pendiente. */
export class RequestTableCall {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(qrToken: string, dinerToken: unknown, type: TableCallType) {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    const now = this.clock();
    const { call, created } = await this.activity.requestCall({
      businessId: table.businessId,
      tableId: table.tableId,
      dinerSessionId: diner.id,
      tableSessionId: diner.tableSessionStatus === 'OPEN' ? diner.tableSessionId : null,
      type,
      cooldownSeconds: TABLE_CALL_LIMITS.cooldownSeconds,
      now,
    });
    if (created) this.events.tablesUpdated(table.businessId, 'call', [table.tableId]);
    const elapsed = (now.getTime() - call.createdAt.getTime()) / 1000;
    return {
      call,
      created,
      /** Segundos para volver a habilitar el botón en la página. */
      cooldownSeconds: Math.max(0, Math.ceil(TABLE_CALL_LIMITS.cooldownSeconds - elapsed)),
    };
  }
}

/** Estado completo para la página de la mesa: pedidos, llamadas y solicitud de cambio. */
export class GetDinerStatus {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    qrToken: string,
    dinerToken: unknown,
  ): Promise<{
    businessId: string;
    tableId: string;
    orders: DinerOrder[];
    calls: TableCallRecord[];
    moveRequest: MoveRequestRecord | null;
  }> {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    const since = new Date(this.clock().getTime() - TABLE_MOVE_LIMITS.showDecisionMinutes * 60_000);
    const [orders, calls, moveRequest] = await Promise.all([
      this.service.listDinerOrders(diner.id),
      this.activity.pendingCallsForTable(table.tableId),
      this.activity.latestMoveRequest(diner.id, since),
    ]);
    return { businessId: table.businessId, tableId: table.tableId, orders, calls, moveRequest };
  }
}

/** Mesas a las que el comensal se puede cambiar: con lugar para su grupo. */
export class GetMoveOptions {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
  ) {}

  async execute(qrToken: string, dinerToken: unknown, partySize: number): Promise<MoveOption[]> {
    const table = await publicTable(this.service, qrToken);
    await requireDiner(this.service, table, dinerToken);
    return this.activity.moveOptions(table.businessId, table.tableId, partySize);
  }
}

export type DinerMoveOutcome =
  | { status: 'MOVED'; table: { number: number; capacity: number; qrToken: string } }
  | { status: 'REQUESTED'; request: MoveRequestRecord };

/**
 * "Cambiar de mesa": a una mesa libre se cambia de inmediato (pedidos y cuenta incluidos);
 * a una ocupada queda una solicitud que aprueba el mesero. El comensal no puede pasarse a una
 * mesa sin lugar para su grupo (el mesero sí puede forzarlo).
 */
export class MoveDiner {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    qrToken: string,
    dinerToken: unknown,
    input: { tableNumber: number; partySize: number },
  ): Promise<DinerMoveOutcome> {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    const target = await this.activity.findMoveTarget(table.businessId, input.tableNumber);
    if (!target) throw new TableNotFoundError();
    if (target.id === table.tableId) throw new TableMoveSameTableError();
    if (target.capacity < input.partySize)
      throw new TableCapacityExceededError(target.capacity, input.partySize);
    const now = this.clock();
    // Con "El mesero debe activar la mesa", cambiarse a una mesa libre también lo aprueba él.
    const needsStaff =
      target.occupied || (await this.service.tableSettings(table.businessId)).activationRequired;

    if (needsStaff) {
      const request = await this.activity.createMoveRequest({
        businessId: table.businessId,
        fromTableId: table.tableId,
        toTableId: target.id,
        dinerSessionId: diner.id,
        partySize: input.partySize,
        now,
      });
      this.events.tablesUpdated(table.businessId, 'move_request', [table.tableId, target.id]);
      return { status: 'REQUESTED', request };
    }

    const move = await this.activity.moveDinerToFreeTable({
      businessId: table.businessId,
      dinerSessionId: diner.id,
      fromTableId: table.tableId,
      toTableId: target.id,
      now,
    });
    this.events.tablesUpdated(table.businessId, 'move', [table.tableId, target.id]);
    return {
      status: 'MOVED',
      table: {
        number: move.toTable.number,
        capacity: move.toTable.capacity,
        qrToken: move.toTable.qrToken,
      },
    };
  }
}

export class CancelMoveRequest {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly activity: TableActivityRepository,
    private readonly events: TableEvents,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(qrToken: string, dinerToken: unknown, requestId: string): Promise<void> {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    await this.activity.cancelMoveRequest(diner.id, requestId, this.clock());
    this.events.tablesUpdated(table.businessId, 'move_request', [table.tableId]);
  }
}
