import { randomUUID } from 'node:crypto';
import { TableNumberTakenError } from '../../domain/errors/TableErrors.js';
import type {
  NewTable,
  TablePatch,
  TableRecord,
  TableRepository,
} from '../ports/TableRepository.js';

type Row = TableRecord & { businessId: string; archivedAt: Date | null };

/** Repositorio en memoria para pruebas de casos de uso (misma semántica que Prisma). */
export class InMemoryTableRepository implements TableRepository {
  readonly rows: Row[] = [];

  constructor(private readonly owners: Record<string, string> = {}) {}

  private activeRows(businessId: string) {
    return this.rows.filter((row) => row.businessId === businessId && row.archivedAt === null);
  }

  private static toRecord(row: Row): TableRecord {
    return {
      id: row.id,
      number: row.number,
      capacity: row.capacity,
      qrToken: row.qrToken,
      qrRotatedAt: row.qrRotatedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async findOwnerBusinessId(ownerUserId: string) {
    return this.owners[ownerUserId] ?? null;
  }

  async list(businessId: string) {
    return this.activeRows(businessId)
      .sort((a, b) => a.number - b.number)
      .map(InMemoryTableRepository.toRecord);
  }

  async findById(businessId: string, tableId: string) {
    const row = this.activeRows(businessId).find((entry) => entry.id === tableId);
    return row ? InMemoryTableRepository.toRecord(row) : null;
  }

  async countActive(businessId: string) {
    return this.activeRows(businessId).length;
  }

  async findTakenNumbers(businessId: string, numbers: number[]) {
    return this.activeRows(businessId)
      .map((row) => row.number)
      .filter((number) => numbers.includes(number));
  }

  async create(businessId: string, tables: NewTable[]) {
    const taken = await this.findTakenNumbers(
      businessId,
      tables.map((table) => table.number),
    );
    if (taken.length) throw new TableNumberTakenError(taken);
    const now = new Date();
    const created = tables.map((table) => ({
      ...table,
      id: randomUUID(),
      businessId,
      qrRotatedAt: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    }));
    this.rows.push(...created);
    return created.map(InMemoryTableRepository.toRecord);
  }

  async update(businessId: string, tableId: string, patch: TablePatch) {
    const row = this.activeRows(businessId).find((entry) => entry.id === tableId);
    if (!row) return null;
    if (
      patch.number !== undefined &&
      this.activeRows(businessId).some(
        (entry) => entry.id !== tableId && entry.number === patch.number,
      )
    )
      throw new TableNumberTakenError([patch.number]);
    Object.assign(row, patch, { updatedAt: new Date() });
    return InMemoryTableRepository.toRecord(row);
  }

  async archive(businessId: string, tableId: string, now: Date) {
    const row = this.activeRows(businessId).find((entry) => entry.id === tableId);
    if (!row) return false;
    row.archivedAt = now;
    return true;
  }

  async rotateQr(businessId: string, tableId: string, qrToken: string, now: Date) {
    const row = this.activeRows(businessId).find((entry) => entry.id === tableId);
    if (!row) return null;
    row.qrToken = qrToken;
    row.qrRotatedAt = now;
    return InMemoryTableRepository.toRecord(row);
  }
}
