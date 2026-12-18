import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  invalidatePublicMenuAfterSuccess,
  isNonCatalogRequest,
} from './public-menu-invalidation.middleware.js';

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
  it('skips order and table routes without touching the database or the caches', async () => {
    mocks.findProduct.mockClear();
    mocks.invalidateBusiness.mockClear();
    mocks.invalidateUser.mockClear();
    for (const originalUrl of [
      '/api/v1/businesses/business-1/orders/restaurant',
      '/api/v1/businesses/orders/order-1/status',
      '/api/v1/businesses/orders/order-1/hand-over',
      '/api/v1/businesses/tables/table-1/close',
    ]) {
      const request = { method: 'POST', originalUrl, user: { id: 'user-1' } } as unknown as Request;
      const response = Object.assign(new EventEmitter(), { statusCode: 201 }) as unknown as Response;
      const next = vi.fn() as NextFunction;
      invalidatePublicMenuAfterSuccess(request, response, next);
      expect(next).toHaveBeenCalledOnce();
      expect(response.listenerCount('finish')).toBe(0);
      response.emit('finish');
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.findProduct).not.toHaveBeenCalled();
    expect(mocks.invalidateBusiness).not.toHaveBeenCalled();
    expect(mocks.invalidateUser).not.toHaveBeenCalled();
  });

  it('keeps catalog routes, including the order catalog, invalidating', () => {
    expect(isNonCatalogRequest('/api/v1/businesses/products/product-1')).toBe(false);
    expect(isNonCatalogRequest('/api/v1/businesses/business-1/categories')).toBe(false);
    expect(isNonCatalogRequest('/api/v1/businesses/mine/order-catalog')).toBe(false);
    expect(isNonCatalogRequest('/api/v1/businesses/ordering-hours/public-menu')).toBe(false);
    expect(isNonCatalogRequest('/api/v1/businesses/business-1/orders/restaurant?x=1')).toBe(true);
  });

  it('skips customers and their personal coupons, including the public checkout preview', () => {
    expect(isNonCatalogRequest('/api/v1/businesses/business-1/customer-discount/preview')).toBe(true);
    expect(isNonCatalogRequest('/api/v1/businesses/customers/customer-1/discounts')).toBe(true);
    expect(isNonCatalogRequest('/api/v1/businesses/business-1/customers')).toBe(true);
    expect(isNonCatalogRequest('/api/v1/businesses/business-1/discounts')).toBe(false);
  });
});
