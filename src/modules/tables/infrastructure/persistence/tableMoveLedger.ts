import { Prisma } from '@prisma/client';
import {
  DinerSessionInvalidError,
  TableMoveNothingSelectedError,
  TableMoveSelectionChangedError,
  TableNotFoundError,
  TableNotFreeError,
  TableNotOccupiedError,
  TableSessionNotOpenError,
} from '../../domain/errors/TableErrors.js';
import { openSessionInTx } from './tableSessionLedger.js';

/*
 * Cambios de mesa DENTRO de una transacción. Reglas:
 * - Se bloquean las dos mesas en orden de id (dos cambios cruzados no se bloquean entre sí).
 * - Una mesa nunca queda con dos cuentas abiertas y ningún pedido queda sin cuenta.
 * - Cada cambio queda en table_moves.
 */

type Tx = Prisma.TransactionClient;

export type LockedTable = { id: string; number: number; capacity: number };

/** Bloquea varias mesas activas del restaurante en orden de id. */
export async function lockTablesInOrderInTx(
  tx: Tx,
  businessId: string,
  tableIds: string[],
): Promise<Map<string, LockedTable>> {
  const ids = [...new Set(tableIds)].sort();
  const rows = await tx.$queryRaw<LockedTable[]>(Prisma.sql`
    SELECT "id", "number", "capacity" FROM "dining_tables"
    WHERE "id" IN (${Prisma.join(ids)}) AND "businessId" = ${businessId} AND "archivedAt" IS NULL
    ORDER BY "id"
    FOR UPDATE`);
  if (rows.length !== ids.length) throw new TableNotFoundError();
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Cierra la cuenta si ya nadie la usa: sin comensales ligados y sin pedidos que cuenten
 * (los cancelados y rechazados no la mantienen abierta).
 */
export async function closeSessionIfUnusedInTx(tx: Tx, sessionId: string, now: Date) {
  const [diners, liveOrders] = await Promise.all([
    tx.dinerSession.count({ where: { tableSessionId: sessionId, revokedAt: null } }),
    tx.order.count({
      where: { tableSessionId: sessionId, status: { notIn: ['CANCELLED', 'REJECTED'] } },
    }),
  ]);
  if (diners > 0 || liveOrders > 0) return false;
  const closed = await tx.tableSession.updateMany({
    where: { id: sessionId, status: 'OPEN' },
    data: { status: 'CLOSED', closedAt: now },
  });
  return closed.count === 1;
}

export type DinerMoveResult = {
  fromTable: LockedTable;
  toTable: LockedTable;
  orderIds: string[];
  toSessionId: string | null;
  originClosed: boolean;
};

/**
 * Mueve a un comensal (sus pedidos y su parte de la cuenta) a otra mesa.
 * - `requireFreeTarget`: el comensal se cambia solo a una mesa libre; si se ocupó → 409.
 * - Con aprobación del mesero, se une a la cuenta abierta de la mesa destino.
 */
export async function moveDinerInTx(
  tx: Tx,
  input: {
    businessId: string;
    dinerSessionId: string;
    fromTableId: string;
    toTableId: string;
    requireFreeTarget: boolean;
    movedByUserId: string | null;
    moveRequestId: string | null;
    now: Date;
  },
): Promise<DinerMoveResult> {
  const tables = await lockTablesInOrderInTx(tx, input.businessId, [
    input.fromTableId,
    input.toTableId,
  ]);
  const fromTable = tables.get(input.fromTableId)!;
  const toTable = tables.get(input.toTableId)!;

  const diner = await tx.dinerSession.findUnique({
    where: { id: input.dinerSessionId },
    select: { id: true, businessId: true, tableId: true, tableSessionId: true, revokedAt: true },
  });
  if (
    !diner ||
    diner.businessId !== input.businessId ||
    diner.tableId !== input.fromTableId ||
    diner.revokedAt
  )
    throw new DinerSessionInvalidError();

  const targetOpen = await tx.tableSession.findFirst({
    where: { tableId: input.toTableId, status: 'OPEN' },
    select: { id: true },
  });
  if (input.requireFreeTarget && targetOpen) throw new TableNotFreeError();

  const fromSessionId = diner.tableSessionId;
  const orders = fromSessionId
    ? await tx.order.findMany({
        where: { dinerSessionId: diner.id, tableSessionId: fromSessionId },
        select: { id: true },
      })
    : [];
  const orderIds = orders.map((order) => order.id);

  // Sin pedidos y con la mesa destino libre no hace falta abrirle cuenta todavía.
  let toSessionId: string | null = targetOpen?.id ?? null;
  if (!toSessionId && orderIds.length > 0)
    toSessionId = (
      await openSessionInTx(tx, input.businessId, input.toTableId, input.now, {
        // Se cambió solo a una mesa libre: el personal debe verificarla.
        openedByDiner: input.movedByUserId === null,
      })
    ).id;

  if (orderIds.length > 0)
    await tx.order.updateMany({
      where: { id: { in: orderIds } },
      data: { tableId: input.toTableId, tableSessionId: toSessionId, updatedAt: input.now },
    });
  await tx.dinerSession.update({
    where: { id: diner.id },
    data: {
      tableId: input.toTableId,
      tableSessionId: toSessionId,
      lastSeenAt: input.now,
      movedAt: input.now,
    },
  });

  // Cualquier otra solicitud pendiente del comensal ya no aplica: ya se cambió.
  await tx.tableMoveRequest.updateMany({
    where: {
      dinerSessionId: diner.id,
      status: 'PENDING',
      ...(input.moveRequestId ? { id: { not: input.moveRequestId } } : {}),
    },
    data: { status: 'CANCELLED', decidedAt: input.now },
  });

  const originClosed = fromSessionId
    ? await closeSessionIfUnusedInTx(tx, fromSessionId, input.now)
    : false;

  await tx.tableMove.create({
    data: {
      businessId: input.businessId,
      fromTableId: input.fromTableId,
      toTableId: input.toTableId,
      fromSessionId,
      toSessionId,
      kind: 'DINER',
      dinerSessionId: diner.id,
      movedByUserId: input.movedByUserId,
      moveRequestId: input.moveRequestId,
      orderIds,
      createdAt: input.now,
    },
  });

  return { fromTable, toTable, orderIds, toSessionId, originClosed };
}

// ── Cambios que hace el mesero desde el panel ─────────────────────────────────────

export type StaffMoveMode = 'FULL' | 'MERGE' | 'PARTIAL';

export type StaffMoveResult = {
  fromTable: LockedTable;
  toTable: LockedTable;
  orderIds: string[];
  toSessionId: string;
  originClosed: boolean;
};

/**
 * Lleva las llamadas pendientes de la mesa origen a la destino. Si la destino ya tiene una
 * pendiente del mismo tipo, la de origen se da por atendida (no se duplican avisos).
 */
async function carryPendingCallsInTx(
  tx: Tx,
  input: { fromTableId: string; toTableId: string; userId: string; now: Date },
) {
  const [fromCalls, toCalls] = await Promise.all([
    tx.tableCall.findMany({
      where: { tableId: input.fromTableId, status: 'PENDING' },
      select: { id: true, type: true },
    }),
    tx.tableCall.findMany({
      where: { tableId: input.toTableId, status: 'PENDING' },
      select: { type: true },
    }),
  ]);
  const taken = new Set(toCalls.map((call) => call.type));
  for (const call of fromCalls) {
    if (taken.has(call.type))
      await tx.tableCall.update({
        where: { id: call.id },
        data: { status: 'ATTENDED', attendedAt: input.now, attendedByUserId: input.userId },
      });
    else await tx.tableCall.update({ where: { id: call.id }, data: { tableId: input.toTableId } });
  }
}

/**
 * El mesero mueve comensales y pedidos de una mesa a otra, en una transacción:
 * - FULL: toda la cuenta a una mesa libre (la cuenta cambia de mesa; la origen queda libre).
 * - MERGE: toda la cuenta se une a la cuenta abierta de la mesa destino (la origen se cierra).
 * - PARTIAL: solo los pedidos y comensales elegidos pasan a la cuenta de la mesa destino
 *   (abierta o nueva); la origen se libera si ya nadie la usa.
 */
export async function staffMoveInTx(
  tx: Tx,
  input: {
    businessId: string;
    fromTableId: string;
    toTableId: string;
    mode: StaffMoveMode;
    orderIds: string[];
    dinerSessionIds: string[];
    userId: string;
    reason: string | null;
    now: Date;
  },
): Promise<StaffMoveResult> {
  const tables = await lockTablesInOrderInTx(tx, input.businessId, [
    input.fromTableId,
    input.toTableId,
  ]);
  const fromTable = tables.get(input.fromTableId)!;
  const toTable = tables.get(input.toTableId)!;

  const [fromSession, toOpen] = await Promise.all([
    tx.tableSession.findFirst({
      where: { tableId: input.fromTableId, status: 'OPEN' },
      select: { id: true },
    }),
    tx.tableSession.findFirst({
      where: { tableId: input.toTableId, status: 'OPEN' },
      select: { id: true },
    }),
  ]);
  if (!fromSession) throw new TableSessionNotOpenError();
  if (input.mode === 'FULL' && toOpen) throw new TableNotFreeError();
  if (input.mode === 'MERGE' && !toOpen) throw new TableNotOccupiedError();

  let toSessionId: string;
  let orderIds: string[];
  let originClosed = false;

  if (input.mode === 'FULL') {
    // La misma cuenta cambia de mesa: nunca hay dos cuentas ni una cuenta sin mesa.
    toSessionId = fromSession.id;
    orderIds = (
      await tx.order.findMany({ where: { tableSessionId: fromSession.id }, select: { id: true } })
    ).map((order) => order.id);
    await tx.tableSession.update({
      where: { id: fromSession.id },
      data: { tableId: input.toTableId },
    });
    await tx.order.updateMany({
      where: { tableSessionId: fromSession.id },
      data: { tableId: input.toTableId, updatedAt: input.now },
    });
    await tx.dinerSession.updateMany({
      where: { tableSessionId: fromSession.id },
      data: { tableId: input.toTableId, movedAt: input.now },
    });
    originClosed = true;
  } else if (input.mode === 'MERGE') {
    toSessionId = toOpen!.id;
    orderIds = (
      await tx.order.findMany({ where: { tableSessionId: fromSession.id }, select: { id: true } })
    ).map((order) => order.id);
    await tx.order.updateMany({
      where: { tableSessionId: fromSession.id },
      data: { tableId: input.toTableId, tableSessionId: toSessionId, updatedAt: input.now },
    });
    await tx.dinerSession.updateMany({
      where: { tableSessionId: fromSession.id },
      data: { tableId: input.toTableId, tableSessionId: toSessionId, movedAt: input.now },
    });
    await tx.tableSession.update({
      where: { id: fromSession.id },
      data: { status: 'CLOSED', closedAt: input.now, closedByUserId: input.userId },
    });
    originClosed = true;
  } else {
    if (!input.orderIds.length && !input.dinerSessionIds.length)
      throw new TableMoveNothingSelectedError();
    const [selectedOrders, selectedDiners] = await Promise.all([
      tx.order.findMany({
        where: { id: { in: input.orderIds }, tableSessionId: fromSession.id },
        select: { id: true },
      }),
      tx.dinerSession.findMany({
        where: { id: { in: input.dinerSessionIds }, tableSessionId: fromSession.id },
        select: { id: true },
      }),
    ]);
    if (
      selectedOrders.length !== new Set(input.orderIds).size ||
      selectedDiners.length !== new Set(input.dinerSessionIds).size
    )
      throw new TableMoveSelectionChangedError();
    // Mover a un comensal mueve todos sus pedidos de esta cuenta.
    const dinerOrders = selectedDiners.length
      ? await tx.order.findMany({
          where: {
            tableSessionId: fromSession.id,
            dinerSessionId: { in: selectedDiners.map((diner) => diner.id) },
          },
          select: { id: true },
        })
      : [];
    orderIds = [...new Set([...selectedOrders, ...dinerOrders].map((order) => order.id))];
    toSessionId =
      toOpen?.id ?? (await openSessionInTx(tx, input.businessId, input.toTableId, input.now)).id;
    if (orderIds.length)
      await tx.order.updateMany({
        where: { id: { in: orderIds } },
        data: { tableId: input.toTableId, tableSessionId: toSessionId, updatedAt: input.now },
      });
    if (selectedDiners.length)
      await tx.dinerSession.updateMany({
        where: { id: { in: selectedDiners.map((diner) => diner.id) } },
        data: { tableId: input.toTableId, tableSessionId: toSessionId, movedAt: input.now },
      });
    originClosed = await closeSessionIfUnusedInTx(tx, fromSession.id, input.now);
  }

  if (originClosed) {
    await carryPendingCallsInTx(tx, { ...input });
    // Las solicitudes de cambio de los comensales de la mesa origen ya no aplican.
    await tx.tableMoveRequest.updateMany({
      where: { fromTableId: input.fromTableId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedAt: input.now, decidedByUserId: input.userId },
    });
  }

  await tx.tableMove.create({
    data: {
      businessId: input.businessId,
      fromTableId: input.fromTableId,
      toTableId: input.toTableId,
      fromSessionId: fromSession.id,
      toSessionId,
      kind:
        input.mode === 'FULL'
          ? 'STAFF_FULL'
          : input.mode === 'MERGE'
            ? 'STAFF_MERGE'
            : 'STAFF_PARTIAL',
      movedByUserId: input.userId,
      orderIds,
      reason: input.reason,
      createdAt: input.now,
    },
  });

  return { fromTable, toTable, orderIds, toSessionId, originClosed };
}
