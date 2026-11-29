import { Prisma } from '@prisma/client';
import {
  DinerPendingLimitError,
  DinerSessionInvalidError,
  TableNotActiveError,
  TableNotFoundError,
  TablePendingLimitError,
} from '../../domain/errors/TableErrors.js';
import { TABLE_ORDER_LIMITS } from '../../domain/tableOrderLimits.js';

/*
 * Operaciones de cuentas de mesa que corren DENTRO de una transacción ajena (por ejemplo, la
 * creación de un pedido). Bloquean la fila de la mesa para que dos pedidos simultáneos no
 * abran dos cuentas; además el índice único parcial table_sessions_one_open_per_table_key lo
 * garantiza en la base.
 */

type Tx = Prisma.TransactionClient;

/** Bloquea la mesa activa del restaurante; lanza TableNotFoundError si no existe o se eliminó. */
export async function lockActiveTableInTx(tx: Tx, businessId: string, tableId: string) {
  const rows = await tx.$queryRaw<{ id: string; number: number }[]>(Prisma.sql`
    SELECT "id", "number" FROM "dining_tables"
    WHERE "id" = ${tableId} AND "businessId" = ${businessId} AND "archivedAt" IS NULL
    FOR UPDATE`);
  const table = rows[0];
  if (!table) throw new TableNotFoundError();
  return table;
}

/** Cuenta abierta de la mesa; la abre si no hay. Requiere la mesa ya bloqueada. */
export async function openSessionInTx(
  tx: Tx,
  businessId: string,
  tableId: string,
  now: Date,
  options: {
    /** La abre un pedido del QR o un cambio de mesa del comensal ("Mesa libre: verificar"). */
    openedByDiner?: boolean;
    /** El personal está en la mesa: verifica la cuenta si la había abierto el QR. */
    verifyBy?: string;
  } = {},
) {
  const open = await tx.tableSession.findFirst({
    where: { tableId, businessId, status: 'OPEN' },
    select: { id: true, openedAt: true, openedByDiner: true, verifiedAt: true },
  });
  if (open) {
    if (options.verifyBy && open.openedByDiner && !open.verifiedAt)
      await tx.tableSession.update({
        where: { id: open.id },
        data: { verifiedAt: now, verifiedByUserId: options.verifyBy },
      });
    return { id: open.id, openedAt: open.openedAt, created: false };
  }
  const created = await tx.tableSession.create({
    data: { businessId, tableId, openedAt: now, openedByDiner: options.openedByDiner ?? false },
    select: { id: true, openedAt: true },
  });
  return { ...created, created: true };
}

export async function prepareTableOrderInTx(
  tx: Tx,
  input: {
    businessId: string;
    tableId: string;
    dinerSessionId?: string | null;
    /** Pedido del mesero: verifica la cuenta si la había abierto el QR. */
    staffUserId?: string | null;
    now: Date;
  },
): Promise<{ tableId: string; tableSessionId: string }> {
  await lockActiveTableInTx(tx, input.businessId, input.tableId);
  const fromQr = Boolean(input.dinerSessionId);
  if (fromQr) {
    // "El mesero debe activar la mesa": un pedido del QR no abre la cuenta por sí solo.
    const open = await tx.tableSession.count({
      where: { tableId: input.tableId, businessId: input.businessId, status: 'OPEN' },
    });
    if (!open) {
      const settings = await tx.businessSettings.findUnique({
        where: { businessId: input.businessId },
        select: { tableActivationRequired: true },
      });
      if (settings?.tableActivationRequired) throw new TableNotActiveError();
    }
  }
  const session = await openSessionInTx(tx, input.businessId, input.tableId, input.now, {
    openedByDiner: fromQr,
    verifyBy: input.staffUserId ?? undefined,
  });

  if (input.dinerSessionId) {
    const diner = await tx.dinerSession.findUnique({
      where: { id: input.dinerSessionId },
      select: { businessId: true, tableId: true, tableSessionId: true, revokedAt: true },
    });
    if (
      !diner ||
      diner.businessId !== input.businessId ||
      diner.tableId !== input.tableId ||
      diner.revokedAt ||
      (diner.tableSessionId !== null && diner.tableSessionId !== session.id)
    )
      throw new DinerSessionInvalidError();
    // Esta actualización bloquea la fila del comensal: si manda varios pedidos a la vez, las
    // transacciones se forman y cada conteo de abajo ya ve los pedidos anteriores.
    await tx.dinerSession.update({
      where: { id: input.dinerSessionId },
      data: { tableSessionId: session.id, lastSeenAt: input.now },
    });
    const [dinerPending, tablePending] = await Promise.all([
      tx.order.count({
        where: { dinerSessionId: input.dinerSessionId, status: 'PENDING_APPROVAL' },
      }),
      tx.order.count({ where: { tableSessionId: session.id, status: 'PENDING_APPROVAL' } }),
    ]);
    if (dinerPending >= TABLE_ORDER_LIMITS.maxPendingPerDiner)
      throw new DinerPendingLimitError(TABLE_ORDER_LIMITS.maxPendingPerDiner);
    // La mesa ya está bloqueada (FOR UPDATE), así que este conteo también es consistente.
    if (tablePending >= TABLE_ORDER_LIMITS.maxPendingPerTable) throw new TablePendingLimitError();
  }

  return { tableId: input.tableId, tableSessionId: session.id };
}
