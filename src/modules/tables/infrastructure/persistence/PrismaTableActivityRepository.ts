import { Prisma, type PrismaClient } from '@prisma/client';
import {
  MoveRequestNotFoundError,
  MoveRequestNotPendingError,
  MoveRequestPendingError,
  TableCallCooldownError,
} from '../../domain/errors/TableErrors.js';
import type {
  DinerMoveSummary,
  MoveOption,
  MoveRequestRecord,
  MoveTarget,
  PendingApproval,
  StaffMoveMode,
  StaffMoveSummary,
  TableActivityRepository,
  TableCallRecord,
  TableCallType,
} from '../../application/ports/TableActivityRepository.js';
import { lockActiveTableInTx } from './tableSessionLedger.js';
import { moveDinerInTx, staffMoveInTx, type DinerMoveResult } from './tableMoveLedger.js';

const callSelect = {
  id: true,
  tableId: true,
  type: true,
  status: true,
  createdAt: true,
  attendedAt: true,
  table: { select: { number: true } },
} satisfies Prisma.TableCallSelect;

type CallRow = Prisma.TableCallGetPayload<{ select: typeof callSelect }>;

function toCall(row: CallRow): TableCallRecord {
  return {
    id: row.id,
    tableId: row.tableId,
    tableNumber: row.table.number,
    type: row.type,
    status: row.status,
    createdAt: row.createdAt,
    attendedAt: row.attendedAt,
  };
}

const requestSelect = {
  id: true,
  fromTableId: true,
  toTableId: true,
  partySize: true,
  status: true,
  createdAt: true,
  decidedAt: true,
  fromTable: { select: { number: true } },
  toTable: { select: { number: true, capacity: true } },
} satisfies Prisma.TableMoveRequestSelect;

type RequestRow = Prisma.TableMoveRequestGetPayload<{ select: typeof requestSelect }>;

function toRequest(row: RequestRow): MoveRequestRecord {
  return {
    id: row.id,
    fromTableId: row.fromTableId,
    fromTableNumber: row.fromTable.number,
    toTableId: row.toTableId,
    toTableNumber: row.toTable.number,
    toTableCapacity: row.toTable.capacity,
    partySize: row.partySize,
    status: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}

function toSummary(result: DinerMoveResult, qrToken: string): DinerMoveSummary {
  return {
    fromTableId: result.fromTable.id,
    toTable: {
      id: result.toTable.id,
      number: result.toTable.number,
      capacity: result.toTable.capacity,
      qrToken,
    },
    orderIds: result.orderIds,
    originClosed: result.originClosed,
  };
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export class PrismaTableActivityRepository implements TableActivityRepository {
  constructor(private readonly prisma: PrismaClient) {}

  // ── Llamadas ────────────────────────────────────────────────────────────────────

  async requestCall(input: {
    businessId: string;
    tableId: string;
    dinerSessionId: string;
    tableSessionId: string | null;
    type: TableCallType;
    cooldownSeconds: number;
    now: Date;
  }): Promise<{ call: TableCallRecord; created: boolean }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Con la mesa bloqueada, dos llamadas simultáneas no se duplican.
        await lockActiveTableInTx(tx, input.businessId, input.tableId);
        const pending = await tx.tableCall.findFirst({
          where: { tableId: input.tableId, type: input.type, status: 'PENDING' },
          select: callSelect,
        });
        if (pending) return { call: toCall(pending), created: false };
        const last = await tx.tableCall.findFirst({
          where: { tableId: input.tableId, type: input.type },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        const elapsed = last ? (input.now.getTime() - last.createdAt.getTime()) / 1000 : Infinity;
        if (elapsed < input.cooldownSeconds)
          throw new TableCallCooldownError(Math.max(1, Math.ceil(input.cooldownSeconds - elapsed)));
        const created = await tx.tableCall.create({
          data: {
            businessId: input.businessId,
            tableId: input.tableId,
            tableSessionId: input.tableSessionId,
            dinerSessionId: input.dinerSessionId,
            type: input.type,
            createdAt: input.now,
          },
          select: callSelect,
        });
        return { call: toCall(created), created: true };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const pending = await this.prisma.tableCall.findFirst({
        where: { tableId: input.tableId, type: input.type, status: 'PENDING' },
        select: callSelect,
      });
      if (!pending) throw error;
      return { call: toCall(pending), created: false };
    }
  }

  async pendingCallsForTable(tableId: string): Promise<TableCallRecord[]> {
    const rows = await this.prisma.tableCall.findMany({
      where: { tableId, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: callSelect,
    });
    return rows.map(toCall);
  }

  async pendingCalls(businessId: string): Promise<TableCallRecord[]> {
    const rows = await this.prisma.tableCall.findMany({
      where: { businessId, status: 'PENDING', table: { archivedAt: null } },
      orderBy: { createdAt: 'asc' },
      select: callSelect,
    });
    return rows.map(toCall);
  }

  async attendCall(
    businessId: string,
    callId: string,
    userId: string,
    now: Date,
  ): Promise<TableCallRecord | null> {
    await this.prisma.tableCall.updateMany({
      where: { id: callId, businessId, status: 'PENDING' },
      data: { status: 'ATTENDED', attendedAt: now, attendedByUserId: userId },
    });
    const row = await this.prisma.tableCall.findFirst({
      where: { id: callId, businessId },
      select: callSelect,
    });
    return row ? toCall(row) : null;
  }

  // ── Cambio de mesa ─────────────────────────────────────────────────────────────

  async moveOptions(
    businessId: string,
    fromTableId: string,
    partySize: number,
  ): Promise<MoveOption[]> {
    const rows = await this.prisma.diningTable.findMany({
      where: {
        businessId,
        archivedAt: null,
        id: { not: fromTableId },
        capacity: { gte: partySize },
      },
      orderBy: { number: 'asc' },
      select: {
        number: true,
        capacity: true,
        sessions: { where: { status: 'OPEN' }, take: 1, select: { id: true } },
      },
    });
    return rows.map((row) => ({
      number: row.number,
      capacity: row.capacity,
      occupied: row.sessions.length > 0,
    }));
  }

  async findMoveTarget(businessId: string, tableNumber: number): Promise<MoveTarget | null> {
    const row = await this.prisma.diningTable.findFirst({
      where: { businessId, archivedAt: null, number: tableNumber },
      select: {
        id: true,
        number: true,
        capacity: true,
        qrToken: true,
        sessions: { where: { status: 'OPEN' }, take: 1, select: { id: true } },
      },
    });
    if (!row) return null;
    const { sessions, ...table } = row;
    return { ...table, occupied: sessions.length > 0 };
  }

  async moveDinerToFreeTable(input: {
    businessId: string;
    dinerSessionId: string;
    fromTableId: string;
    toTableId: string;
    now: Date;
  }): Promise<DinerMoveSummary> {
    const result = await this.prisma.$transaction((tx) =>
      moveDinerInTx(tx, {
        ...input,
        requireFreeTarget: true,
        movedByUserId: null,
        moveRequestId: null,
      }),
    );
    return toSummary(result, await this.qrTokenOf(input.toTableId));
  }

  async createMoveRequest(input: {
    businessId: string;
    fromTableId: string;
    toTableId: string;
    dinerSessionId: string;
    partySize: number;
    now: Date;
  }): Promise<MoveRequestRecord> {
    try {
      const { now, ...data } = input;
      const row = await this.prisma.tableMoveRequest.create({
        data: { ...data, createdAt: now },
        select: requestSelect,
      });
      return toRequest(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new MoveRequestPendingError();
      throw error;
    }
  }

  async latestMoveRequest(dinerSessionId: string, since: Date): Promise<MoveRequestRecord | null> {
    const row = await this.prisma.tableMoveRequest.findFirst({
      where: {
        dinerSessionId,
        OR: [{ status: 'PENDING' }, { decidedAt: { gte: since } }],
      },
      orderBy: { createdAt: 'desc' },
      select: requestSelect,
    });
    return row ? toRequest(row) : null;
  }

  async cancelMoveRequest(dinerSessionId: string, requestId: string, now: Date): Promise<void> {
    const changed = await this.prisma.tableMoveRequest.updateMany({
      where: { id: requestId, dinerSessionId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedAt: now },
    });
    if (changed.count === 1) return;
    const exists = await this.prisma.tableMoveRequest.count({
      where: { id: requestId, dinerSessionId },
    });
    if (!exists) throw new MoveRequestNotFoundError();
    throw new MoveRequestNotPendingError();
  }

  async pendingMoveRequests(businessId: string): Promise<MoveRequestRecord[]> {
    const rows = await this.prisma.tableMoveRequest.findMany({
      where: { businessId, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: requestSelect,
    });
    return rows.map(toRequest);
  }

  async decideMoveRequest(input: {
    businessId: string;
    requestId: string;
    approve: boolean;
    userId: string;
    now: Date;
  }): Promise<{
    request: MoveRequestRecord;
    move: DinerMoveSummary | null;
    stale: boolean;
  } | null> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id" FROM "table_move_requests"
        WHERE "id" = ${input.requestId} AND "businessId" = ${input.businessId}
        FOR UPDATE`);
      if (!locked.length) return null;
      const request = await tx.tableMoveRequest.findUniqueOrThrow({
        where: { id: input.requestId },
        select: {
          ...requestSelect,
          dinerSessionId: true,
          dinerSession: {
            select: {
              tableId: true,
              revokedAt: true,
              tableSession: { select: { status: true } },
            },
          },
        },
      });
      if (request.status !== 'PENDING') throw new MoveRequestNotPendingError();

      const decide = (status: 'APPROVED' | 'REJECTED' | 'CANCELLED') =>
        tx.tableMoveRequest.update({
          where: { id: input.requestId },
          data: { status, decidedAt: input.now, decidedByUserId: input.userId },
          select: requestSelect,
        });

      if (!input.approve)
        return { request: toRequest(await decide('REJECTED')), move: null, stale: false };

      // El comensal ya no está en la mesa de origen (se cambió o se cerró la cuenta).
      const diner = request.dinerSession;
      if (
        diner.tableId !== request.fromTableId ||
        diner.revokedAt ||
        diner.tableSession?.status === 'CLOSED'
      )
        return { request: toRequest(await decide('CANCELLED')), move: null, stale: true };

      const result = await moveDinerInTx(tx, {
        businessId: input.businessId,
        dinerSessionId: request.dinerSessionId,
        fromTableId: request.fromTableId,
        toTableId: request.toTableId,
        requireFreeTarget: false,
        movedByUserId: input.userId,
        moveRequestId: input.requestId,
        now: input.now,
      });
      return { request: toRequest(await decide('APPROVED')), move: result, stale: false };
    });
    if (!outcome) return null;
    return {
      request: outcome.request,
      stale: outcome.stale,
      move: outcome.move
        ? toSummary(outcome.move, await this.qrTokenOf(outcome.move.toTable.id))
        : null,
    };
  }

  async staffMove(input: {
    businessId: string;
    fromTableId: string;
    toTableId: string;
    mode: StaffMoveMode;
    orderIds: string[];
    dinerSessionIds: string[];
    userId: string;
    reason: string | null;
    now: Date;
  }): Promise<StaffMoveSummary> {
    const result = await this.prisma.$transaction((tx) => staffMoveInTx(tx, input), {
      timeout: 15_000,
    });
    return {
      fromTableId: result.fromTable.id,
      toTable: {
        id: result.toTable.id,
        number: result.toTable.number,
        capacity: result.toTable.capacity,
      },
      orderIds: result.orderIds,
      originClosed: result.originClosed,
    };
  }

  async pendingApprovals(businessId: string): Promise<PendingApproval[]> {
    const rows = await this.prisma.order.findMany({
      where: {
        businessId,
        status: 'PENDING_APPROVAL',
        table: { archivedAt: null },
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true,
        orderNumber: true,
        total: true,
        createdAt: true,
        table: { select: { id: true, number: true } },
        _count: { select: { items: true } },
      },
    });
    return rows.flatMap((row) =>
      row.table
        ? [
            {
              orderId: row.id,
              orderNumber: row.orderNumber,
              tableId: row.table.id,
              tableNumber: row.table.number,
              total: row.total.toNumber(),
              itemCount: row._count.items,
              createdAt: row.createdAt,
            },
          ]
        : [],
    );
  }

  private async qrTokenOf(tableId: string) {
    const row = await this.prisma.diningTable.findUniqueOrThrow({
      where: { id: tableId },
      select: { qrToken: true },
    });
    return row.qrToken;
  }
}
