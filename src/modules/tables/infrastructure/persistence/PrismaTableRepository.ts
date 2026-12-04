import { Prisma, type PrismaClient } from '@prisma/client';
import {
  TableHasOpenSessionError,
  TableNumberTakenError,
} from '../../domain/errors/TableErrors.js';
import type {
  NewTable,
  TablePatch,
  TableRecord,
  TableRepository,
} from '../../application/ports/TableRepository.js';

const tableSelect = {
  id: true,
  number: true,
  capacity: true,
  qrToken: true,
  qrRotatedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DiningTableSelect;

const active = (businessId: string) => ({ businessId, archivedAt: null });

/** El índice único parcial de número por mesa activa se traduce a un error de dominio. */
function isNumberConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export class PrismaTableRepository implements TableRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findOwnerBusinessId(ownerUserId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: { businessId: true },
    });
    return user?.businessId ?? null;
  }

  list(businessId: string): Promise<TableRecord[]> {
    return this.prisma.diningTable.findMany({
      where: active(businessId),
      orderBy: { number: 'asc' },
      select: tableSelect,
    });
  }

  findById(businessId: string, tableId: string): Promise<TableRecord | null> {
    return this.prisma.diningTable.findFirst({
      where: { id: tableId, ...active(businessId) },
      select: tableSelect,
    });
  }

  countActive(businessId: string): Promise<number> {
    return this.prisma.diningTable.count({ where: active(businessId) });
  }

  async findTakenNumbers(businessId: string, numbers: number[]): Promise<number[]> {
    const rows = await this.prisma.diningTable.findMany({
      where: { ...active(businessId), number: { in: numbers } },
      select: { number: true },
    });
    return rows.map((row) => row.number);
  }

  async create(businessId: string, tables: NewTable[]): Promise<TableRecord[]> {
    try {
      return await this.prisma.$transaction(
        tables.map((table) =>
          this.prisma.diningTable.create({
            data: { businessId, ...table },
            select: tableSelect,
          }),
        ),
      );
    } catch (error) {
      if (!isNumberConflict(error)) throw error;
      // Otra petición tomó alguno de los números entre la validación y el guardado.
      throw new TableNumberTakenError(
        await this.findTakenNumbers(
          businessId,
          tables.map((table) => table.number),
        ),
      );
    }
  }

  async update(
    businessId: string,
    tableId: string,
    patch: TablePatch,
  ): Promise<TableRecord | null> {
    try {
      const changed = await this.prisma.diningTable.updateMany({
        where: { id: tableId, ...active(businessId) },
        data: patch,
      });
      if (changed.count !== 1) return null;
    } catch (error) {
      if (isNumberConflict(error) && patch.number !== undefined)
        throw new TableNumberTakenError([patch.number]);
      throw error;
    }
    return this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId },
      select: tableSelect,
    });
  }

  async archive(businessId: string, tableId: string, now: Date): Promise<boolean> {
    // Una mesa con la cuenta abierta no se elimina (sus pedidos se quedarían sin mesa).
    const changed = await this.prisma.diningTable.updateMany({
      where: { id: tableId, ...active(businessId), sessions: { none: { status: 'OPEN' } } },
      data: { archivedAt: now },
    });
    if (changed.count === 1) return true;
    const exists = await this.prisma.diningTable.count({
      where: { id: tableId, ...active(businessId) },
    });
    if (exists) throw new TableHasOpenSessionError();
    return false;
  }

  async rotateQr(
    businessId: string,
    tableId: string,
    qrToken: string,
    now: Date,
  ): Promise<TableRecord | null> {
    const changed = await this.prisma.diningTable.updateMany({
      where: { id: tableId, ...active(businessId) },
      data: { qrToken, qrRotatedAt: now },
    });
    if (changed.count !== 1) return null;
    return this.prisma.diningTable.findFirst({
      where: { id: tableId, businessId },
      select: tableSelect,
    });
  }
}
