import type { CreateOrderDTO } from '@/modules/orders/application/dto/OrderDTO.js';
import type { Order } from '@/modules/orders/domain/entities/Order.js';
import {
  generateDinerToken,
  hashDinerToken,
  isWellFormedDinerToken,
} from '../../domain/dinerTokens.js';
import {
  DinerMovedError,
  DinerSessionInvalidError,
  TableDayInvalidError,
  TableNotFoundError,
} from '../../domain/errors/TableErrors.js';
import { tableDayRange, type TableDayRange } from '../../domain/tableDay.js';
import { DINER_SESSION_LIMITS } from '../../domain/tableOrderLimits.js';
import { isWellFormedTableToken } from '../../domain/tableRules.js';
import type { TableRepository } from '../ports/TableRepository.js';
import type {
  DinerSessionRecord,
  PastTableSessionsPage,
  PublicTable,
  TableDaySummary,
  TableOrderCreator,
  TableServiceRepository,
  TableSessionSummary,
} from '../ports/TableServiceRepository.js';
import { ownerBusinessId, systemClock, type Clock } from './tableUseCases.js';

// ── Panel (con sesión del restaurante) ─────────────────────────────────────────────

/** El mesero abre la cuenta (por ejemplo, para capturar el primer pedido él mismo). */
export class OpenTableSession {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<TableSessionSummary> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const session = await this.service.openSession(businessId, tableId, this.clock(), ownerUserId);
    if (!session) throw new TableNotFoundError();
    return session;
  }
}

/** "Mesa libre: verificar" → el mesero confirma que sí hay comensales en la mesa. */
export class VerifyTableSession {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<void> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const ok = await this.service.verifySession(businessId, tableId, ownerUserId, this.clock());
    if (!ok) throw new TableNotFoundError();
  }
}

/** Ajuste "El mesero debe activar la mesa" (apagado por defecto). */
export class TableSettingsUseCase {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
  ) {}

  async get(ownerUserId: string) {
    return this.service.tableSettings(await ownerBusinessId(this.tables, ownerUserId));
  }

  async update(ownerUserId: string, input: { activationRequired: boolean }) {
    return this.service.updateTableSettings(await ownerBusinessId(this.tables, ownerUserId), input);
  }
}

/** Cobrar y liberar la mesa: solo sin pedidos por aceptar ni en cocina. */
export class CloseTableSession {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<void> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const closed = await this.service.closeSession(businessId, tableId, ownerUserId, this.clock());
    if (!closed) throw new TableNotFoundError();
  }
}

/** Historial: las cuentas que ya se cerraron en esta mesa ("Cuentas anteriores"). */
export class ListPastTableSessions {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
  ) {}

  async execute(
    ownerUserId: string,
    tableId: string,
    page: { cursor?: string; limit: number },
  ): Promise<PastTableSessionsPage> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const result = await this.service.listPastSessions(businessId, tableId, page);
    if (!result) throw new TableNotFoundError();
    return result;
  }
}

/** Resumen de una mesa en un día (hoy por defecto): cuentas, horas y dinero cobrado. */
export class GetTableDaySummary {
  constructor(
    private readonly tables: TableRepository,
    private readonly service: TableServiceRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    ownerUserId: string,
    tableId: string,
    date?: string,
  ): Promise<{ range: TableDayRange; timezone: string; summary: TableDaySummary }> {
    const businessId = await ownerBusinessId(this.tables, ownerUserId);
    const timezone = await this.service.businessTimezone(businessId);
    const range = tableDayRange(date, timezone, this.clock());
    if (!range) throw new TableDayInvalidError();
    const summary = await this.service.daySummary(businessId, tableId, range);
    if (!summary) throw new TableNotFoundError();
    return { range, timezone, summary };
  }
}

// ── Comensal (público, sin registro) ───────────────────────────────────────────────

async function publicTable(service: TableServiceRepository, qrToken: string) {
  if (!isWellFormedTableToken(qrToken)) throw new TableNotFoundError();
  const table = await service.findPublicTable(qrToken);
  if (!table) throw new TableNotFoundError();
  return table;
}

/** Sin actividad por `DINER_SESSION_LIMITS.idleHours`, la sesión del comensal ya no sirve. */
function isExpired(diner: DinerSessionRecord, now: Date) {
  return now.getTime() - diner.lastSeenAt.getTime() >= DINER_SESSION_LIMITS.idleHours * 3_600_000;
}

/**
 * La sesión sirve si es de esta mesa, no se revocó (al cerrar la cuenta), su cuenta (si ya
 * tiene) sigue abierta y no venció por inactividad.
 */
function isUsable(
  diner: DinerSessionRecord | null,
  table: PublicTable,
  now: Date,
): diner is DinerSessionRecord {
  return Boolean(
    diner &&
    diner.businessId === table.businessId &&
    diner.tableId === table.tableId &&
    !diner.revokedAt &&
    diner.tableSessionStatus !== 'CLOSED' &&
    !isExpired(diner, now),
  );
}

/** Mesa a la que se cambió el comensal (su sesión sigue viva, pero en otra mesa). */
function movedTo(diner: DinerSessionRecord | null, table: PublicTable, now: Date) {
  if (
    !diner ||
    isExpired(diner, now) ||
    diner.businessId !== table.businessId ||
    diner.tableId === table.tableId ||
    diner.revokedAt ||
    diner.tableSessionStatus === 'CLOSED' ||
    !diner.table.active ||
    // Solo si de verdad se cambió; escanear el QR de otra mesa no es un cambio.
    !diner.hasMoved
  )
    return null;
  return { number: diner.table.number, qrToken: diner.table.qrToken };
}

export async function requireDiner(
  service: TableServiceRepository,
  table: PublicTable,
  dinerToken: unknown,
  now: Date = new Date(),
): Promise<DinerSessionRecord> {
  if (!isWellFormedDinerToken(dinerToken)) throw new DinerSessionInvalidError();
  const diner = await service.findDinerSession(hashDinerToken(dinerToken));
  if (isUsable(diner, table, now)) {
    // Cada uso renueva la vigencia (como mucho una escritura por minuto).
    if (now.getTime() - diner.lastSeenAt.getTime() >= DINER_SESSION_LIMITS.touchEverySeconds * 1000)
      await service.touchDinerSession(diner.id, now);
    return diner;
  }
  // Un comensal que dejó esta mesa ya no pide aquí: se le dice a cuál se cambió.
  const target = movedTo(diner, table, now);
  if (target) throw new DinerMovedError(target.number, target.qrToken);
  throw new DinerSessionInvalidError();
}

export { publicTable };

export class GetPublicTable {
  constructor(private readonly service: TableServiceRepository) {}

  execute(qrToken: string): Promise<PublicTable> {
    return publicTable(this.service, qrToken);
  }
}

/**
 * Al abrir la página de la mesa: reutiliza la sesión anónima del navegador si sigue sirviendo
 * en esta mesa, o crea una nueva. Nunca pide nombre, teléfono ni cuenta.
 */
export class StartDinerSession {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(
    qrToken: string,
    existingToken: unknown,
  ): Promise<{
    table: PublicTable;
    dinerToken: string;
    movedTo?: { number: number; qrToken: string };
  }> {
    const table = await publicTable(this.service, qrToken);
    const now = this.clock();
    if (isWellFormedDinerToken(existingToken)) {
      const diner = await this.service.findDinerSession(hashDinerToken(existingToken));
      if (isUsable(diner, table, now)) {
        await this.service.touchDinerSession(diner.id, now);
        return { table, dinerToken: existingToken };
      }
      // Volvió a la página de la mesa que dejó: se le indica su mesa actual.
      const target = movedTo(diner, table, now);
      if (target) return { table, dinerToken: existingToken, movedTo: target };
    }
    const dinerToken = generateDinerToken();
    await this.service.createDinerSession({
      businessId: table.businessId,
      tableId: table.tableId,
      tokenHash: hashDinerToken(dinerToken),
      now,
    });
    return { table, dinerToken };
  }
}

/** Pedido del comensal: nace "Esperando confirmación" y no llega a cocina hasta que se acepta. */
export class CreateDinerOrder {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly orders: TableOrderCreator,
  ) {}

  async execute(
    qrToken: string,
    dinerToken: unknown,
    input: Pick<CreateOrderDTO, 'items' | 'notes' | 'expectedSubtotal' | 'acceptPriceChange'>,
    idempotencyKey?: string,
  ): Promise<Order> {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    return this.orders.createForTable(
      table.businessId,
      { tableId: table.tableId, dinerSessionId: diner.id },
      { customer: { name: null, phone: null }, ...input },
      // La llave se acota al comensal: un reintento suyo no duplica el pedido y una llave
      // ajena nunca devuelve el pedido de otra persona.
      idempotencyKey ? `diner:${diner.id}:${idempotencyKey}` : undefined,
    );
  }
}

/** El comensal cancela su pedido mientras sigue esperando al mesero. */
export class CancelDinerOrder {
  constructor(
    private readonly service: TableServiceRepository,
    private readonly orders: TableOrderCreator,
  ) {}

  async execute(qrToken: string, dinerToken: unknown, orderId: string): Promise<void> {
    const table = await publicTable(this.service, qrToken);
    const diner = await requireDiner(this.service, table, dinerToken);
    await this.orders.cancelByDiner(diner.id, orderId);
  }
}
