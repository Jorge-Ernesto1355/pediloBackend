import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { PrismaTourProgressRepository } from './PrismaTourProgressRepository.js';
import { TourProgressService } from '../../application/services/TourProgressService.js';
import {
  completeTourSchema,
  tourParamsSchema,
} from '@/modules/Account/presentation/http/validators/tour.schemas.js';

function prismaWith(stored: number | null | undefined) {
  let current = stored;
  const user = {
    findUnique: vi.fn(async () => (current === undefined ? null : { comandaTourVersion: current })),
    updateMany: vi.fn(async ({ data }: { data: { comandaTourVersion: number } }) => {
      // Simula el WHERE: solo sube.
      if (current === undefined) return { count: 0 };
      if (current === null || current < data.comandaTourVersion) {
        current = data.comandaTourVersion;
        return { count: 1 };
      }
      return { count: 0 };
    }),
  };
  return { prisma: { user } as unknown as PrismaClient, user };
}

describe('PrismaTourProgressRepository', () => {
  it('reads null for a user that never finished the tour', async () => {
    const { prisma } = prismaWith(null);
    await expect(new PrismaTourProgressRepository(prisma).get('u1')).resolves.toEqual({
      comanda: null,
    });
  });

  it('returns null for an unknown user', async () => {
    const { prisma } = prismaWith(undefined);
    await expect(new PrismaTourProgressRepository(prisma).get('u1')).resolves.toBeNull();
  });

  it('raises the version with a conditional update', async () => {
    const { prisma, user } = prismaWith(null);
    await expect(new PrismaTourProgressRepository(prisma).raise('u1', 'comanda', 1)).resolves.toBe(
      1,
    );
    expect(user.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'u1',
        OR: [{ comandaTourVersion: null }, { comandaTourVersion: { lt: 1 } }],
      },
      data: { comandaTourVersion: 1 },
    });
  });

  it('never lowers a newer saved version', async () => {
    const { prisma } = prismaWith(3);
    await expect(new PrismaTourProgressRepository(prisma).raise('u1', 'comanda', 2)).resolves.toBe(
      3,
    );
  });
});

describe('TourProgressService', () => {
  it('delegates reads and completions to the repository', async () => {
    const repository = {
      get: vi.fn().mockResolvedValue({ comanda: null }),
      raise: vi.fn().mockResolvedValue(1),
    };
    const service = new TourProgressService(repository);
    await expect(service.get('u1')).resolves.toEqual({ comanda: null });
    await expect(service.complete('u1', 'comanda', 1)).resolves.toBe(1);
    expect(repository.raise).toHaveBeenCalledWith('u1', 'comanda', 1);
  });
});

describe('tour schemas', () => {
  it('accepts a known tour and a positive integer version', () => {
    expect(tourParamsSchema.safeParse({ tour: 'comanda' }).success).toBe(true);
    expect(completeTourSchema.safeParse({ version: 1 }).success).toBe(true);
  });

  it('rejects unknown tours and invalid versions', () => {
    expect(tourParamsSchema.safeParse({ tour: 'otro' }).success).toBe(false);
    for (const version of [0, -1, 1.5, '1', 1001]) {
      expect(completeTourSchema.safeParse({ version }).success).toBe(false);
    }
    expect(completeTourSchema.safeParse({ version: 1, extra: true }).success).toBe(false);
  });
});

describe('TourProgressController', () => {
  it('passes database errors to next instead of leaving the request hanging', async () => {
    const { TourProgressController } =
      await import('@/modules/Account/presentation/http/TourProgressController.js');
    const failure = new Error('database down');
    const controller = new TourProgressController(
      new TourProgressService({ get: vi.fn().mockRejectedValue(failure), raise: vi.fn() }),
    );
    const next = vi.fn();
    controller.get({ user: { id: 'u1' } } as never, {} as never, next);
    await vi.waitFor(() => expect(next).toHaveBeenCalledWith(failure));
  });
});
