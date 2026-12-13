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

describe('order status counts', () => {
  it('counts every status plus ALL without grouping tables', async () => {
    const count = vi.fn().mockResolvedValue(3);
    const groupBy = vi.fn();
    const result = await repositoryWith({ count, groupBy }).statusCounts('user-1', {
      businessId: 'business-1',
    });
    expect(result).toMatchObject({ PENDING: 3, REJECTED: 3, ALL: 3 });
    expect(count).toHaveBeenCalledTimes(9);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it('counts cards (table accounts + loose orders) when tables are grouped', async () => {
    const count = vi.fn().mockResolvedValue(2);
    const groupBy = vi.fn().mockResolvedValue([{ tableSessionId: 'a' }, { tableSessionId: 'b' }]);
    const result = await repositoryWith({ count, groupBy }).statusCounts('user-1', {
      businessId: 'business-1',
      groupTables: true,
    });
    // PENDING agrupa: 2 cuentas + 2 sueltos. DELIVERED no agrupa: cuenta pedidos.
    expect(result.PENDING).toBe(4);
    expect(result.ALL).toBe(4);
    expect(result.DELIVERED).toBe(2);
  });

  it('rejects a business that is not the owner’s', async () => {
    const repository = repositoryWith({ count: vi.fn(), groupBy: vi.fn() });
    await expect(
      repository.statusCounts('user-1', { businessId: 'other-business' }),
    ).rejects.toThrow();
  });
});
