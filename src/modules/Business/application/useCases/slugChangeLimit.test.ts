import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { Business } from '../../domain/Entities/Business.js';
import { MAX_SLUG_CHANGES } from '../../domain/businessSlug.js';
import { SlugChangeLimitReachedError } from '../../domain/errors/BusinessErrors.js';
import type { BusinessRepository } from '../../domain/ports/BusinessRepository.js';
import { PrismaBusinessRepository } from '../../infrastructure/persistence/PrismaBusinessRepository.js';
import type { ImageStorage } from '../ports/ImageStorage.js';
import { UpdateBusiness } from './UpdateBusiness.js';

function business(slugChangeCount: number) {
  return Business.create({
    id: 'biz-1',
    name: 'Tacos Don Pepe',
    slug: 'tacos-don-pepe',
    slugChangeCount,
    qrCodeToken: 'qr',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function repository(owned: Business) {
  return {
    getByUserId: vi.fn().mockResolvedValue(owned),
    isSlugTaken: vi.fn().mockResolvedValue(false),
    getImages: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue(owned),
    getById: vi.fn().mockResolvedValue(owned),
  } as unknown as BusinessRepository;
}
const storage = {} as ImageStorage;

describe('límite de cambios de URL', () => {
  it(`permite ${MAX_SLUG_CHANGES} cambios y avisa cuántos quedan`, () => {
    expect(MAX_SLUG_CHANGES).toBe(3);
    expect(business(0).slugChangesLeft).toBe(3);
    expect(business(2).toJSON().slugChangesLeft).toBe(1);
    expect(business(5).slugChangesLeft).toBe(0);
  });

  it('con cambios disponibles, guarda la nueva URL', async () => {
    const repo = repository(business(2));
    await new UpdateBusiness(repo, storage).execute('user-1', 'biz-1', {
      slug: 'tacos-pepe',
    } as never);
    expect(repo.update).toHaveBeenCalled();
  });

  it('sin cambios disponibles, no deja cambiar la URL', async () => {
    const repo = repository(business(3));
    await expect(
      new UpdateBusiness(repo, storage).execute('user-1', 'biz-1', { slug: 'tacos-pepe' } as never),
    ).rejects.toBeInstanceOf(SlugChangeLimitReachedError);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('sin cambios disponibles, igual puede guardar lo demás (misma URL o sin URL)', async () => {
    const repo = repository(business(3));
    await new UpdateBusiness(repo, storage).execute('user-1', 'biz-1', {
      slug: 'tacos-don-pepe',
      name: 'Tacos Don Pepe Centro',
    } as never);
    await new UpdateBusiness(repo, storage).execute('user-1', 'biz-1', { name: 'Otro' } as never);
    expect(repo.update).toHaveBeenCalledTimes(2);
  });

  it('el repositorio vuelve a comprobarlo al guardar (dos guardados a la vez)', async () => {
    const transaction = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ slug: 'tacos-don-pepe' }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        update: vi.fn(),
      },
      businessSlugHistory: { deleteMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    };
    const prisma = {
      $transaction: (run: (tx: typeof transaction) => unknown) => run(transaction),
    } as unknown as PrismaClient;
    const repo = new PrismaBusinessRepository(prisma, { invalidateUser: vi.fn() } as never);
    await expect(repo.update('biz-1', { slug: 'tacos-pepe' })).rejects.toBeInstanceOf(
      SlugChangeLimitReachedError,
    );
    expect(transaction.business.updateMany).toHaveBeenCalledWith({
      where: { id: 'biz-1', slugChangeCount: { lt: 3 } },
      data: { slugChangeCount: { increment: 1 } },
    });
    expect(transaction.business.update).not.toHaveBeenCalled();
    expect(transaction.businessSlugHistory.create).not.toHaveBeenCalled();
  });
});
