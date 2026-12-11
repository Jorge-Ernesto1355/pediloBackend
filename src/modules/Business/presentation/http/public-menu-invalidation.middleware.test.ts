import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { invalidatePublicMenuAfterSuccess } from './public-menu-invalidation.middleware.js';

const mocks = vi.hoisted(() => ({
  invalidateBusiness: vi.fn().mockResolvedValue(null),
  invalidateUser: vi.fn().mockResolvedValue(undefined),
  findProduct: vi.fn().mockResolvedValue({ businessId: 'business-1' }),
}));

vi.mock('@/libs/prisma.js', () => ({
  prisma: { product: { findUnique: mocks.findProduct } },
}));
vi.mock('../../infrastructure/cache/PublicMenuCache.js', () => ({
  publicMenuCache: { invalidateBusiness: mocks.invalidateBusiness, scheduleRebuild: vi.fn() },
}));
vi.mock('@/shared/cache/CreateMenuResponseCache.js', () => ({
  createMenuResponseCache: { invalidateUser: mocks.invalidateUser },
}));
vi.mock('../../infrastructure/persistence/PrismaPublicBusinessRepository.js', () => ({
  PrismaPublicBusinessRepository: class {},
}));

describe('invalidatePublicMenuAfterSuccess', () => {
  it('registers a single finish listener when several routers run it for the same request', async () => {
    const request = {
      method: 'PATCH',
      originalUrl: '/api/v1/businesses/products/product-1',
      user: { id: 'user-1' },
    } as unknown as Request;
    const response = Object.assign(new EventEmitter(), { statusCode: 200 }) as unknown as Response;
    const next = vi.fn() as NextFunction;

    for (let i = 0; i < 12; i += 1) invalidatePublicMenuAfterSuccess(request, response, next);

    expect(next).toHaveBeenCalledTimes(12);
    expect(response.listenerCount('finish')).toBe(1);
    expect(mocks.findProduct).toHaveBeenCalledTimes(1);

    response.emit('finish');
    await vi.waitFor(() => expect(mocks.invalidateBusiness).toHaveBeenCalledTimes(1));
    expect(mocks.invalidateBusiness).toHaveBeenCalledWith('business-1');
    expect(mocks.invalidateUser).toHaveBeenCalledTimes(1);
  });
});
