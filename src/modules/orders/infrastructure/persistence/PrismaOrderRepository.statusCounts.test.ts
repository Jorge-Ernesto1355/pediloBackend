import { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';

// Conteos de las pestañas de la comanda: una sola consulta HTTP para todos los estados.

function repositoryWith(counts: {
  count: ReturnType<typeof vi.fn>;
  groupBy: ReturnType<typeof vi.fn>;
}) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        businessId: 'business-1',
        business: { settings: { timezone: 'America/Mazatlan' } },
      }),
    },
    order: counts,
  } as unknown as PrismaClient;
  return new PrismaOrderRepository(prisma);
}

type Row = { status: string; tableSessionId: string | null };

/** `groupBy` de Prisma sobre un arreglo de pedidos (solo lo que usa `statusCounts`). */
function fakeGroupBy(rows: Row[]) {
  return vi.fn(async (args: { by: (keyof Row)[]; where: { tableSessionId?: unknown } }) => {
    const scoped = args.where.tableSessionId ? rows.filter((row) => row.tableSessionId) : rows;
    const groups = new Map<string, Row & { _count: { _all: number } }>();
    for (const row of scoped) {
      const key = args.by.map((field) => row[field]).join('|');
      const group = groups.get(key) ?? { ...row, _count: { _all: 0 } };
      group._count._all += 1;
      groups.set(key, group);
    }
    return [...groups.values()];
  });
}

describe('order status counts', () => {
  const rows: Row[] = [
    { status: 'PENDING', tableSessionId: null },
    { status: 'PENDING', tableSessionId: null },
    { status: 'PENDING', tableSessionId: 'mesa-a' },
    { status: 'PENDING', tableSessionId: 'mesa-a' },
    { status: 'PENDING', tableSessionId: 'mesa-b' },
    { status: 'READY', tableSessionId: 'mesa-a' },
    { status: 'DELIVERED', tableSessionId: 'mesa-c' },
    { status: 'DELIVERED', tableSessionId: 'mesa-c' },
  ];

  it('counts every status plus ALL without grouping tables, in one query', async () => {
    const count = vi.fn();
    const groupBy = fakeGroupBy(rows);
    const result = await repositoryWith({ count, groupBy }).statusCounts('user-1', {
      businessId: 'business-1',
    });
    expect(result).toMatchObject({ PENDING: 5, READY: 1, DELIVERED: 2, REJECTED: 0, ALL: 8 });
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(count).not.toHaveBeenCalled();
  });

  it('counts cards (table accounts + loose orders) when tables are grouped', async () => {
    const groupBy = fakeGroupBy(rows);
    const result = await repositoryWith({ count: vi.fn(), groupBy }).statusCounts('user-1', {
      businessId: 'business-1',
      groupTables: true,
    });
    // PENDING: cuentas a y b + 2 sueltos. DELIVERED no agrupa: cuenta pedidos. Una cuenta con
    // rondas en varios estados cuenta una vez en ALL: a, b, c + 2 sueltos.
    expect(result.PENDING).toBe(4);
    expect(result.READY).toBe(1);
    expect(result.DELIVERED).toBe(2);
    expect(result.REJECTED).toBe(0);
    expect(result.ALL).toBe(5);
    expect(groupBy).toHaveBeenCalledTimes(2);
  });

  it('rejects a business that is not the owner’s', async () => {
    const repository = repositoryWith({ count: vi.fn(), groupBy: vi.fn() });
    await expect(
      repository.statusCounts('user-1', { businessId: 'other-business' }),
    ).rejects.toThrow();
  });
});
