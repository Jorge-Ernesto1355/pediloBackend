import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PrismaBusinessRepository } from './PrismaBusinessRepository.js';
import { PrismaPublicBusinessRepository } from './PrismaPublicBusinessRepository.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

function repo(
  current: { id: string } | null,
  previous: { businessId: string; lastVisitedAt?: Date } | null,
) {
  const prisma = {
    business: { findUnique: vi.fn().mockResolvedValue(current) },
    businessSlugHistory: {
      findUnique: vi.fn().mockResolvedValue(previous && { lastVisitedAt: daysAgo(1), ...previous }),
    },
  } as unknown as PrismaClient;
  return new PrismaBusinessRepository(prisma, { invalidateUser: vi.fn() } as never);
}

describe('PrismaBusinessRepository.isSlugTaken', () => {
  it('libre si nadie la usa ni la usó', async () => {
    expect(await repo(null, null).isSlugTaken('tacos-don-pepe')).toBe(false);
  });

  it('ocupada si es la URL actual de otro negocio', async () => {
    expect(await repo({ id: 'biz-1' }, null).isSlugTaken('tacos-don-pepe', 'biz-2')).toBe(true);
  });

  it('ocupada si fue la URL de otro negocio y la siguen visitando', async () => {
    expect(await repo(null, { businessId: 'biz-1' }).isSlugTaken('tacos-don-pepe')).toBe(true);
    const visited29 = repo(null, { businessId: 'biz-1', lastVisitedAt: daysAgo(29) });
    expect(await visited29.isSlugTaken('tacos-don-pepe', 'biz-2')).toBe(true);
  });

  it('libre si fue la URL de otro negocio pero lleva un mes sin visitas', async () => {
    const stale = repo(null, { businessId: 'biz-1', lastVisitedAt: daysAgo(31) });
    expect(await stale.isSlugTaken('tacos-don-pepe', 'biz-2')).toBe(false);
    expect(await stale.isSlugTaken('tacos-don-pepe')).toBe(false);
  });

  it('el mismo negocio puede volver a una URL suya anterior', async () => {
    expect(await repo(null, { businessId: 'biz-1' }).isSlugTaken('tacos-don-pepe', 'biz-1')).toBe(
      false,
    );
    expect(await repo({ id: 'biz-1' }, null).isSlugTaken('tacos-don-pepe', 'biz-1')).toBe(false);
  });
});

describe('PrismaPublicBusinessRepository.markPreviousSlugVisited', () => {
  it('renueva la visita como mucho una vez por hora', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { businessSlugHistory: { updateMany } } as unknown as PrismaClient;
    await new PrismaPublicBusinessRepository(prisma).markPreviousSlugVisited('tacos-viejo');
    const { where, data } = updateMany.mock.calls[0]![0];
    expect(where.slug).toBe('tacos-viejo');
    expect(Date.now() - where.lastVisitedAt.lt.getTime()).toBeGreaterThanOrEqual(
      60 * 60 * 1000 - 50,
    );
    expect(data.lastVisitedAt).toBeInstanceOf(Date);
  });
});
