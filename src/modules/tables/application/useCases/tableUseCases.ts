import { batchNumbers, generateTableQrToken, TABLE_LIMITS } from '../../domain/tableRules.js';
import {
  TableBusinessNotFoundError,
  TableLimitReachedError,
  TableNotFoundError,
  TableNumberTakenError,
} from '../../domain/errors/TableErrors.js';
import type { TablePatch, TableRecord, TableRepository } from '../ports/TableRepository.js';

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

/**
 * Restaurante del usuario autenticado. El id SIEMPRE sale de la sesión; nunca se confía
 * en un id que mande el navegador.
 */
export async function ownerBusinessId(
  repository: TableRepository,
  ownerUserId: string,
): Promise<string> {
  const businessId = await repository.findOwnerBusinessId(ownerUserId);
  if (!businessId) throw new TableBusinessNotFoundError();
  return businessId;
}

async function ensureRoomFor(repository: TableRepository, businessId: string, adding: number) {
  const active = await repository.countActive(businessId);
  if (active + adding > TABLE_LIMITS.maxActiveTables)
    throw new TableLimitReachedError(TABLE_LIMITS.maxActiveTables);
}

async function ensureNumbersFree(
  repository: TableRepository,
  businessId: string,
  numbers: number[],
) {
  const taken = await repository.findTakenNumbers(businessId, numbers);
  if (taken.length > 0) throw new TableNumberTakenError(taken);
}

export class ListTables {
  constructor(private readonly repository: TableRepository) {}

  async execute(ownerUserId: string): Promise<TableRecord[]> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    return this.repository.list(businessId);
  }
}

export class CreateTable {
  constructor(private readonly repository: TableRepository) {}

  async execute(
    ownerUserId: string,
    input: { number: number; capacity: number },
  ): Promise<TableRecord> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    await ensureRoomFor(this.repository, businessId, 1);
    await ensureNumbersFree(this.repository, businessId, [input.number]);
    const [table] = await this.repository.create(businessId, [
      { ...input, qrToken: generateTableQrToken() },
    ]);
    if (!table) throw new Error('Created table could not be loaded');
    return table;
  }
}

/** Crea las mesas `from`…`to` con la misma capacidad. Si algún número ya existe, no crea ninguna. */
export class CreateTablesBatch {
  constructor(private readonly repository: TableRepository) {}

  async execute(
    ownerUserId: string,
    input: { from: number; to: number; capacity: number },
  ): Promise<TableRecord[]> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    const numbers = batchNumbers(input.from, input.to);
    await ensureRoomFor(this.repository, businessId, numbers.length);
    await ensureNumbersFree(this.repository, businessId, numbers);
    return this.repository.create(
      businessId,
      numbers.map((number) => ({
        number,
        capacity: input.capacity,
        qrToken: generateTableQrToken(),
      })),
    );
  }
}

export class UpdateTable {
  constructor(private readonly repository: TableRepository) {}

  async execute(ownerUserId: string, tableId: string, patch: TablePatch): Promise<TableRecord> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    if (patch.number !== undefined) {
      const current = await this.repository.findById(businessId, tableId);
      if (!current) throw new TableNotFoundError();
      if (current.number !== patch.number)
        await ensureNumbersFree(this.repository, businessId, [patch.number]);
    }
    const table = await this.repository.update(businessId, tableId, patch);
    if (!table) throw new TableNotFoundError();
    return table;
  }
}

export class ArchiveTable {
  constructor(
    private readonly repository: TableRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<void> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    const archived = await this.repository.archive(businessId, tableId, this.clock());
    if (!archived) throw new TableNotFoundError();
  }
}

/** Nuevo QR para la mesa; el anterior deja de funcionar al instante. */
export class RegenerateTableQr {
  constructor(
    private readonly repository: TableRepository,
    private readonly clock: Clock = systemClock,
  ) {}

  async execute(ownerUserId: string, tableId: string): Promise<TableRecord> {
    const businessId = await ownerBusinessId(this.repository, ownerUserId);
    const table = await this.repository.rotateQr(
      businessId,
      tableId,
      generateTableQrToken(),
      this.clock(),
    );
    if (!table) throw new TableNotFoundError();
    return table;
  }
}
