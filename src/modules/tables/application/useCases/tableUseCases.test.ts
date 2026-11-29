import { beforeEach, describe, expect, it } from 'vitest';
import { isWellFormedTableToken, TABLE_LIMITS } from '../../domain/tableRules.js';
import { InMemoryTableRepository } from './inMemoryTableRepository.js';
import {
  ArchiveTable,
  CreateTable,
  CreateTablesBatch,
  ListTables,
  RegenerateTableQr,
  UpdateTable,
} from './tableUseCases.js';

const OWNER = 'owner-a';
const OTHER_OWNER = 'owner-b';

describe('mesas · casos de uso', () => {
  let repository: InMemoryTableRepository;

  beforeEach(() => {
    repository = new InMemoryTableRepository({
      [OWNER]: 'business-a',
      [OTHER_OWNER]: 'business-b',
    });
  });

  it('crea una mesa con su capacidad y un QR bien formado', async () => {
    const table = await new CreateTable(repository).execute(OWNER, { number: 3, capacity: 4 });
    expect(table).toMatchObject({ number: 3, capacity: 4, qrRotatedAt: null });
    expect(isWellFormedTableToken(table.qrToken)).toBe(true);
  });

  it('rechaza un número repetido en el mismo restaurante pero no en otro', async () => {
    await new CreateTable(repository).execute(OWNER, { number: 1, capacity: 2 });
    await expect(
      new CreateTable(repository).execute(OWNER, { number: 1, capacity: 6 }),
    ).rejects.toMatchObject({ code: 'TABLE_NUMBER_TAKEN', statusCode: 409 });
    await expect(
      new CreateTable(repository).execute(OTHER_OWNER, { number: 1, capacity: 2 }),
    ).resolves.toMatchObject({ number: 1 });
  });

  it('crea en lote con la capacidad elegida y QR distintos', async () => {
    const tables = await new CreateTablesBatch(repository).execute(OWNER, {
      from: 1,
      to: 5,
      capacity: 6,
    });
    expect(tables.map((table) => table.number)).toEqual([1, 2, 3, 4, 5]);
    expect(tables.every((table) => table.capacity === 6)).toBe(true);
    expect(new Set(tables.map((table) => table.qrToken)).size).toBe(5);
  });

  it('si un número del lote ya existe no crea ninguna y dice cuáles chocan', async () => {
    await new CreateTable(repository).execute(OWNER, { number: 4, capacity: 2 });
    await expect(
      new CreateTablesBatch(repository).execute(OWNER, { from: 3, to: 6, capacity: 4 }),
    ).rejects.toMatchObject({ code: 'TABLE_NUMBER_TAKEN', details: { numbers: [4] } });
    expect(await new ListTables(repository).execute(OWNER)).toHaveLength(1);
  });

  it('respeta el máximo de mesas activas', async () => {
    const max = TABLE_LIMITS.maxActiveTables;
    for (let start = 1; start <= max; start += TABLE_LIMITS.maxBatch) {
      await new CreateTablesBatch(repository).execute(OWNER, {
        from: start,
        to: Math.min(max, start + TABLE_LIMITS.maxBatch - 1),
        capacity: 2,
      });
    }
    await expect(
      new CreateTable(repository).execute(OWNER, { number: max + 1, capacity: 2 }),
    ).rejects.toMatchObject({ code: 'TABLE_LIMIT_REACHED' });
  });

  it('edita capacidad y número; no permite tomar el número de otra mesa', async () => {
    const create = new CreateTable(repository);
    const first = await create.execute(OWNER, { number: 1, capacity: 2 });
    await create.execute(OWNER, { number: 2, capacity: 2 });
    const update = new UpdateTable(repository);

    await expect(update.execute(OWNER, first.id, { capacity: 8 })).resolves.toMatchObject({
      number: 1,
      capacity: 8,
    });
    await expect(
      update.execute(OWNER, first.id, { number: 1, capacity: 3 }),
    ).resolves.toMatchObject({ capacity: 3 });
    await expect(update.execute(OWNER, first.id, { number: 2 })).rejects.toMatchObject({
      code: 'TABLE_NUMBER_TAKEN',
    });
    await expect(update.execute(OWNER, first.id, { number: 10 })).resolves.toMatchObject({
      number: 10,
    });
  });

  it('una mesa de otro restaurante se comporta como inexistente', async () => {
    const table = await new CreateTable(repository).execute(OWNER, { number: 1, capacity: 2 });
    await expect(
      new UpdateTable(repository).execute(OTHER_OWNER, table.id, { capacity: 9 }),
    ).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND', statusCode: 404 });
    await expect(new ArchiveTable(repository).execute(OTHER_OWNER, table.id)).rejects.toMatchObject(
      { code: 'TABLE_NOT_FOUND' },
    );
    await expect(
      new RegenerateTableQr(repository).execute(OTHER_OWNER, table.id),
    ).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });
    expect(await new ListTables(repository).execute(OTHER_OWNER)).toEqual([]);
  });

  it('eliminar libera el número y saca la mesa de la lista', async () => {
    const table = await new CreateTable(repository).execute(OWNER, { number: 7, capacity: 2 });
    await new ArchiveTable(repository).execute(OWNER, table.id);
    expect(await new ListTables(repository).execute(OWNER)).toEqual([]);
    await expect(
      new CreateTable(repository).execute(OWNER, { number: 7, capacity: 4 }),
    ).resolves.toMatchObject({ number: 7, capacity: 4 });
  });

  it('regenerar el QR cambia el token y marca la fecha', async () => {
    const now = new Date('2026-11-24T18:00:00Z');
    const table = await new CreateTable(repository).execute(OWNER, { number: 1, capacity: 2 });
    const rotated = await new RegenerateTableQr(repository, () => now).execute(OWNER, table.id);
    expect(rotated.qrToken).not.toBe(table.qrToken);
    expect(isWellFormedTableToken(rotated.qrToken)).toBe(true);
    expect(rotated.qrRotatedAt).toEqual(now);
  });

  it('sin negocio responde BUSINESS_NOT_FOUND', async () => {
    await expect(new ListTables(repository).execute('sin-negocio')).rejects.toMatchObject({
      code: 'BUSINESS_NOT_FOUND',
    });
  });
});
