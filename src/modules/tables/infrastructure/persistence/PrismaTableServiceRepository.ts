import type { PrismaClient } from '@prisma/client';
import {
  TableSessionHasActiveOrdersError,
  TableSessionNotOpenError,
} from '../../domain/errors/TableErrors.js';
import type {
  DinerOrder,
  DinerSessionRecord,
  PastTableSessionsPage,
  PublicTable,
  TableDayAccount,
  TableDaySummary,
  TableServiceRepository,
  TableSessionSummary,
  TableWithSession,
} from '../../application/ports/TableServiceRepository.js';
import { DEFAULT_TABLE_TIMEZONE, tableDayRange } from '../../domain/tableDay.js';
import { lockActiveTableInTx, openSessionInTx } from './tableSessionLedger.js';

const tableSelect = {
  id: true,
  number: true,
  capacity: true,
  qrToken: true,
  qrRotatedAt: true,
  createdAt: true,
  updatedAt: true,
  sessions: {
    where: { status: 'OPEN' as const },
    take: 1,
    select: { id: true, openedAt: true, openedByDiner: true, verifiedAt: true },
  },
};

const sessionSelect = { id: true, openedAt: true, openedByDiner: true, verifiedAt: true } as const;
type SessionRow = { id: string; openedAt: Date; openedByDiner: boolean; verifiedAt: Date | null };

const ACCEPTED = ['PENDING', 'PREPARING', 'READY'] as const;
const IN_KITCHEN = ['PENDING', 'PREPARING'] as const;

type SessionCounts = Omit<
  TableSessionSummary,
  'id' | 'openedAt' | 'lastActivityAt' | 'stale' | 'needsVerification'
> & {
  lastOrderAt: Date | null;
};

function emptyCounts(): SessionCounts {
  return {
    pendingApprovalCount: 0,
    inKitchenCount: 0,
    acceptedCount: 0,
    acceptedTotal: 0,
    lastOrderAt: null,
  };
}

/** Resumen final: la última actividad es el pedido más reciente o la apertura. */
function summary(session: SessionRow, counts: SessionCounts = emptyCounts()): TableSessionSummary {
  const { lastOrderAt, ...rest } = counts;
  return {
    id: session.id,
    openedAt: session.openedAt,
    ...rest,
    lastActivityAt: lastOrderAt && lastOrderAt > session.openedAt ? lastOrderAt : session.openedAt,
    stale: false,
    needsVerification: session.openedByDiner && session.verifiedAt === null,
  };
}

export class PrismaTableServiceRepository implements TableServiceRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Conteos y total (solo aceptados) de varias cuentas en una consulta. */
  private async countsFor(sessionIds: string[]): Promise<Map<string, SessionCounts>> {
    const counts = new Map(sessionIds.map((id) => [id, emptyCounts()]));
    if (!sessionIds.length) return counts;
    const groups = await this.prisma.order.groupBy({
      by: ['tableSessionId', 'status'],
      where: { tableSessionId: { in: sessionIds } },
      _count: { _all: true },
      _sum: { total: true },
      _max: { createdAt: true },
    });
    for (const group of groups) {
      const entry = group.tableSessionId ? counts.get(group.tableSessionId) : undefined;
      if (!entry) continue;
      const count = group._count._all;
      const latest = group._max.createdAt;
      if (latest && (!entry.lastOrderAt || latest > entry.lastOrderAt)) entry.lastOrderAt = latest;
      if (group.status === 'PENDING_APPROVAL') entry.pendingApprovalCount += count;
      if ((IN_KITCHEN as readonly string[]).includes(group.status)) entry.inKitchenCount += count;
      if ((ACCEPTED as readonly string[]).includes(group.status)) {
        entry.acceptedCount += count;
        entry.acceptedTotal =
          Math.round((entry.acceptedTotal + (group._sum.total?.toNumber() ?? 0)) * 100) / 100;
      }
    }
    return counts;
  }

  private async withSessions(
    rows: Array<{
      id: string;
      number: number;
      capacity: number;
      qrToken: string;
      qrRotatedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
      sessions: SessionRow[];
    }>,
  ): Promise<TableWithSession[]> {
    const counts = await this.countsFor(rows.flatMap((row) => row.sessions.map((s) => s.id)));
    return rows.map(({ sessions, ...table }) => {
      const open = sessions[0];
      return {
        ...table,
        session: open ? summary(open, counts.get(open.id)) : null,
      };
    });
  }

  async listWithSessions(businessId: string): Promise<TableWithSession[]> {
    const rows = await this.prisma.diningTable.findMany({
      where: { businessId, archivedAt: null },
      orderBy: { number: 'asc' },
      select: tableSelect,
    });
    const [tables, today] = await Promise.all([
      this.withSessions(rows),
      this.todayTotals(
        businessId,
        rows.map((row) => row.id),
      ),
    ]);
    return tables.map((table) => ({
      ...table,
      today: today.get(table.id) ?? { accountsCount: 0, revenue: 0 },
    }));
  }

  /** Cuentas abiertas hoy y dinero cobrado hoy de varias mesas en dos consultas. */
  private async todayTotals(
    businessId: string,
    tableIds: string[],
  ): Promise<Map<string, { accountsCount: number; revenue: number }>> {
    const totals = new Map<string, { accountsCount: number; revenue: number }>();
    if (!tableIds.length) return totals;
    const range = tableDayRange(
      undefined,
      await this.businessTimezone(businessId),
      this.clock(),
    )!;
    const sessions = await this.prisma.tableSession.findMany({
      where: { businessId, tableId: { in: tableIds }, openedAt: { gte: range.start, lt: range.end } },
      select: { id: true, tableId: true, status: true },
    });
    if (!sessions.length) return totals;
    const closedIds = sessions.filter((s) => s.status === 'CLOSED').map((s) => s.id);
    const sums = closedIds.length
      ? await this.prisma.order.groupBy({
          by: ['tableSessionId'],
          where: { tableSessionId: { in: closedIds }, status: { in: [...ACCEPTED] } },
          _sum: { total: true },
        })
      : [];
    const bySession = new Map(
      sums.map((row) => [row.tableSessionId, row._sum.total?.toNumber() ?? 0]),
    );
    for (const session of sessions) {
      const entry = totals.get(session.tableId) ?? { accountsCount: 0, revenue: 0 };
      entry.accountsCount += 1;
      entry.revenue = Math.round((entry.revenue + (bySession.get(session.id) ?? 0)) * 100) / 100;
      totals.set(session.tableId, entry);
    }
    return totals;
  }

  async businessTimezone(businessId: string): Promise<string> {
    const settings = await this.prisma.businessSettings.findUnique({
      where: { businessId },
      select: { timezone: true },
    });
    return settings?.timezone || DEFAULT_TABLE_TIMEZONE;
  }

  async findWithSession(businessId: string, tableId: string): Promise<TableWithSession | null> {
    const row = await this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId, archivedAt: null },
      select: tableSelect,
    });
    if (!row) return null;
    const [table] = await this.withSessions([row]);
    return table ?? null;
  }

  async openSession(
    businessId: string,
    tableId: string,
    now: Date,
    userId?: string,
  ): Promise<TableSessionSummary | null> {
    const exists = await this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId, archivedAt: null },
      select: { id: true },
    });
    if (!exists) return null;
    const session = await this.prisma.$transaction(async (tx) => {
      await lockActiveTableInTx(tx, businessId, tableId);
      // "Abrir cuenta" del mesero sobre una cuenta abierta por el QR también la verifica.
      return openSessionInTx(tx, businessId, tableId, now, { verifyBy: userId });
    });
    const row = await this.prisma.tableSession.findUniqueOrThrow({
      where: { id: session.id },
      select: sessionSelect,
    });
    const counts = await this.countsFor([session.id]);
    return summary(row, counts.get(session.id));
  }

  async verifySession(
    businessId: string,
    tableId: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const verified = await this.prisma.tableSession.updateMany({
      where: { businessId, tableId, status: 'OPEN', openedByDiner: true, verifiedAt: null },
      data: { verifiedAt: now, verifiedByUserId: userId },
    });
    if (verified.count > 0) return true;
    // Sin nada que verificar: responde si al menos hay una cuenta abierta.
    return (
      (await this.prisma.tableSession.count({ where: { businessId, tableId, status: 'OPEN' } })) > 0
    );
  }

  async tableSettings(businessId: string): Promise<{ activationRequired: boolean }> {
    const settings = await this.prisma.businessSettings.findUnique({
      where: { businessId },
      select: { tableActivationRequired: true },
    });
    return { activationRequired: settings?.tableActivationRequired ?? false };
  }

  async updateTableSettings(
    businessId: string,
    input: { activationRequired: boolean },
  ): Promise<{ activationRequired: boolean }> {
    const settings = await this.prisma.businessSettings.upsert({
      where: { businessId },
      create: { businessId, tableActivationRequired: input.activationRequired },
      update: { tableActivationRequired: input.activationRequired },
      select: { tableActivationRequired: true },
    });
    return { activationRequired: settings.tableActivationRequired };
  }

  async hasOpenSession(tableId: string): Promise<boolean> {
    return (await this.prisma.tableSession.count({ where: { tableId, status: 'OPEN' } })) > 0;
  }

  async closeSession(
    businessId: string,
    tableId: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const exists = await this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId, archivedAt: null },
      select: { id: true },
    });
    if (!exists) return false;
    await this.prisma.$transaction(async (tx) => {
      // Con la mesa bloqueada no puede entrar un pedido nuevo mientras se cierra.
      await lockActiveTableInTx(tx, businessId, tableId);
      const session = await tx.tableSession.findFirst({
        where: { tableId, businessId, status: 'OPEN' },
        select: { id: true },
      });
      if (!session) throw new TableSessionNotOpenError();
      const [pendingApproval, inKitchen] = await Promise.all([
        tx.order.count({ where: { tableSessionId: session.id, status: 'PENDING_APPROVAL' } }),
        tx.order.count({
          where: { tableSessionId: session.id, status: { in: [...IN_KITCHEN] } },
        }),
      ]);
      if (pendingApproval > 0 || inKitchen > 0)
        throw new TableSessionHasActiveOrdersError(pendingApproval, inKitchen);
      await tx.tableSession.update({
        where: { id: session.id },
        data: { status: 'CLOSED', closedAt: now, closedByUserId: userId },
      });
      await tx.dinerSession.updateMany({
        where: { tableSessionId: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      // Cobrar responde "Pedir la cuenta" (y cualquier llamada pendiente de la mesa) y deja
      // sin efecto las solicitudes de cambio de sus comensales.
      await tx.tableCall.updateMany({
        where: { tableId, status: 'PENDING' },
        data: { status: 'ATTENDED', attendedAt: now, attendedByUserId: userId },
      });
      await tx.tableMoveRequest.updateMany({
        where: { fromTableId: tableId, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedAt: now, decidedByUserId: userId },
      });
    });
    return true;
  }

  async listPastSessions(
    businessId: string,
    tableId: string,
    page: { cursor?: string; limit: number },
  ): Promise<PastTableSessionsPage | null> {
    const exists = await this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId, archivedAt: null },
      select: { id: true },
    });
    if (!exists) return null;
    // Una de más para saber si hay otra página. Orden estable aunque dos cierres coincidan.
    const rows = await this.prisma.tableSession.findMany({
      where: { businessId, tableId, status: 'CLOSED' },
      orderBy: [{ closedAt: 'desc' }, { id: 'desc' }],
      ...(page.cursor ? { cursor: { id: page.cursor }, skip: 1 } : {}),
      take: page.limit + 1,
      select: { id: true, openedAt: true, closedAt: true, closedByUserId: true },
    });
    const visible = rows.slice(0, page.limit);
    if (!visible.length) return { sessions: [], nextCursor: null };
    const described = await this.describeSessions(businessId, tableId, visible);
    return {
      sessions: described.map((session) => ({
        ...session,
        closedAt: session.closedAt ?? session.openedAt,
      })),
      nextCursor: rows.length > page.limit ? (visible[visible.length - 1]?.id ?? null) : null,
    };
  }

  /** Cuentas de la mesa con sus totales, quién cerró y cómo llegó o se unió (historial y resumen). */
  private async describeSessions(
    businessId: string,
    tableId: string,
    visible: Array<{
      id: string;
      openedAt: Date;
      closedAt: Date | null;
      closedByUserId: string | null;
    }>,
  ) {
    const ids = visible.map((row) => row.id);
    const userIds = [
      ...new Set(visible.map((row) => row.closedByUserId).filter((id): id is string => !!id)),
    ];
    const [groups, users, moves] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['tableSessionId', 'status'],
        where: { tableSessionId: { in: ids } },
        _count: { _all: true },
        _sum: { total: true },
      }),
      userIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      this.prisma.tableMove.findMany({
        where: {
          businessId,
          OR: [
            { kind: 'STAFF_MERGE', fromSessionId: { in: ids } },
            { kind: 'STAFF_FULL', toSessionId: { in: ids }, toTableId: tableId },
          ],
        },
        orderBy: { createdAt: 'asc' },
        select: {
          kind: true,
          fromSessionId: true,
          toSessionId: true,
          fromTable: { select: { number: true } },
          toTable: { select: { number: true } },
        },
      }),
    ]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    return visible.map((row) => {
      let acceptedCount = 0;
      let acceptedTotal = 0;
      let discardedCount = 0;
      for (const group of groups) {
        if (group.tableSessionId !== row.id) continue;
        if ((ACCEPTED as readonly string[]).includes(group.status)) {
          acceptedCount += group._count._all;
          acceptedTotal =
            Math.round((acceptedTotal + (group._sum.total?.toNumber() ?? 0)) * 100) / 100;
        } else if (group.status === 'REJECTED' || group.status === 'CANCELLED') {
          discardedCount += group._count._all;
        }
      }
      const merged = moves.find(
        (move) => move.kind === 'STAFF_MERGE' && move.fromSessionId === row.id,
      );
      // La primera vez que la cuenta llegó completa a esta mesa.
      const arrived = moves.find(
        (move) => move.kind === 'STAFF_FULL' && move.toSessionId === row.id,
      );
      return {
        id: row.id,
        openedAt: row.openedAt,
        closedAt: row.closedAt,
        closedByName: row.closedByUserId ? (names.get(row.closedByUserId) ?? null) : null,
        acceptedCount,
        acceptedTotal,
        discardedCount,
        mergedIntoTableNumber: merged?.toTable.number ?? null,
        movedFromTableNumber: arrived?.fromTable.number ?? null,
      };
    });
  }

  async daySummary(
    businessId: string,
    tableId: string,
    range: { start: Date; end: Date },
  ): Promise<TableDaySummary | null> {
    const exists = await this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId, archivedAt: null },
      select: { id: true },
    });
    if (!exists) return null;
    const rows = await this.prisma.tableSession.findMany({
      where: { businessId, tableId, openedAt: { gte: range.start, lt: range.end } },
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, status: true, openedAt: true, closedAt: true, closedByUserId: true },
    });
    const described = await this.describeSessions(businessId, tableId, rows);
    const accounts: TableDayAccount[] = described.map((account, index) => ({
      ...account,
      open: rows[index]!.status === 'OPEN',
    }));
    const sum = (list: TableDayAccount[]) =>
      Math.round(list.reduce((total, account) => total + account.acceptedTotal, 0) * 100) / 100;
    return {
      accounts,
      accountsCount: accounts.length,
      revenue: sum(accounts.filter((account) => !account.open)),
      openTotal: sum(accounts.filter((account) => account.open)),
    };
  }

  async findPublicTable(qrToken: string): Promise<PublicTable | null> {
    const row = await this.prisma.diningTable.findFirst({
      where: { qrToken, archivedAt: null },
      select: {
        id: true,
        businessId: true,
        number: true,
        capacity: true,
        business: { select: { name: true, slug: true, logoUrl: true } },
      },
    });
    if (!row) return null;
    return {
      tableId: row.id,
      businessId: row.businessId,
      number: row.number,
      capacity: row.capacity,
      business: row.business,
    };
  }

  async findDinerSession(tokenHash: string): Promise<DinerSessionRecord | null> {
    const row = await this.prisma.dinerSession.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        businessId: true,
        tableId: true,
        tableSessionId: true,
        revokedAt: true,
        lastSeenAt: true,
        movedAt: true,
        tableSession: { select: { status: true } },
        table: { select: { number: true, qrToken: true, archivedAt: true } },
      },
    });
    if (!row) return null;
    const { tableSession, table, movedAt, ...diner } = row;
    return {
      ...diner,
      hasMoved: movedAt !== null,
      tableSessionStatus: tableSession?.status ?? null,
      table: { number: table.number, qrToken: table.qrToken, active: table.archivedAt === null },
    };
  }

  createDinerSession(input: {
    businessId: string;
    tableId: string;
    tokenHash: string;
    now: Date;
  }): Promise<{ id: string }> {
    return this.prisma.dinerSession.create({
      data: {
        businessId: input.businessId,
        tableId: input.tableId,
        tokenHash: input.tokenHash,
        createdAt: input.now,
        lastSeenAt: input.now,
      },
      select: { id: true },
    });
  }

  async touchDinerSession(id: string, now: Date): Promise<void> {
    await this.prisma.dinerSession.update({ where: { id }, data: { lastSeenAt: now } });
  }

  async listDinerOrders(dinerSessionId: string): Promise<DinerOrder[]> {
    const rows = await this.prisma.order.findMany({
      where: { dinerSessionId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        total: true,
        createdAt: true,
        rejectedReason: true,
        cancelledByUserId: true,
        cancelledReason: true,
        items: { orderBy: { id: 'asc' }, select: { productName: true, quantity: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      orderNumber: row.orderNumber,
      status: row.status,
      total: row.total.toNumber(),
      createdAt: row.createdAt,
      rejectedReason: row.rejectedReason,
      cancelledByStaff: row.status === 'CANCELLED' && row.cancelledByUserId !== null,
      cancelledReason: row.cancelledReason,
      items: row.items.map((item) => ({ name: item.productName, quantity: item.quantity })),
    }));
  }
}
