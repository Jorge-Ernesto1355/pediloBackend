import { Prisma, PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '@/modules/delivery/domain/deliveryTokens.js';
import { OrderInvalidStatusTransitionError } from '../../domain/errors/OrderErrors.js';
import { orderListSchema } from '../../presentation/http/order.schemas.js';
import { GetOrderTracking } from '../../application/useCases/GetOrderTracking.js';
import { orderEventHub } from '../sse/OrderEventHub.js';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';

// Solicitudes del menú público: esperan a que el restaurante las acepte antes de ir a cocina.

const CREATED_AT = new Date('2026-12-04T18:00:00.000Z');

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    businessId: 'business-1',
    customerId: null,
    orderNumber: 1247,
    status: 'PENDING_APPROVAL' as const,
    source: 'PUBLIC' as const,
    subtotal: new Prisma.Decimal(100),
    total: new Prisma.Decimal(100),
    customerName: 'Ana',
    customerPhone: null,
    notes: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    items: [],
    statusHistory: [{ status: 'PENDING_APPROVAL' as const, createdAt: CREATED_AT }],
    ...overrides,
  };
}

function creationPrisma(row: ReturnType<typeof orderRow>) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    business: { findUnique: vi.fn().mockResolvedValue({ id: 'business-1' }) },
    inventorySettings: { findUnique: vi.fn().mockResolvedValue(null) },
    product: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'product-1',
          businessId: 'business-1',
          name: 'Producto',
          price: new Prisma.Decimal(100),
          isAvailable: true,
          optionGroups: [],
          comboIncludes: [],
        },
      ]),
    },
    order: {
      aggregate: vi.fn().mockResolvedValue({ _max: { orderNumber: 1246 } }),
      create: vi.fn().mockResolvedValue({ id: row.id, createdAt: CREATED_AT }),
    },
    orderItem: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    orderItemOption: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    orderItemRemovedIngredient: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    orderStatusHistory: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    business: tx.business,
    product: tx.product,
    inventorySettings: tx.inventorySettings,
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
    order: { findUnique: vi.fn().mockResolvedValue(row) },
  } as unknown as PrismaClient;
  return { prisma, tx };
}

afterEach(() => vi.restoreAllMocks());

describe('public menu order creation', () => {
  it('waits for approval and hands the customer a tracking key (only its hash is stored)', async () => {
    vi.spyOn(orderEventHub, 'publishNewOrder').mockImplementation(() => undefined);
    const { prisma, tx } = creationPrisma(orderRow());

    const order = await new PrismaOrderRepository(prisma).create('business-1', {
      customer: { name: 'Ana', phone: null },
      items: [{ productId: 'product-1', quantity: 1 }],
    });

    const data = tx.order.create.mock.calls[0]?.[0].data;
    expect(data.status).toBe('PENDING_APPROVAL');
    expect(tx.orderStatusHistory.createMany).toHaveBeenCalledWith({
      data: [{ orderId: 'order-1', status: 'PENDING_APPROVAL' }],
    });
    const token = order.toJSON().trackingToken;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data.trackingToken).toBe(hashToken(token!));
  });

  it('orders captured by the staff go straight to the kitchen, without a tracking key', async () => {
    vi.spyOn(orderEventHub, 'publishNewOrder').mockImplementation(() => undefined);
    const { prisma, tx } = creationPrisma(orderRow({ status: 'PENDING', source: 'RESTAURANT' }));
    (prisma as unknown as { user: unknown }).user = {
      findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1' }),
    };
    (tx as unknown as { user: unknown }).user = {
      findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }),
    };

    const order = await new PrismaOrderRepository(prisma)
      .createForRestaurant('user-1', 'business-1', {
        customer: { name: null, phone: null },
        items: [{ productId: 'product-1', quantity: 1 }],
      })
      .catch((error: unknown) => error);

    expect(order).not.toBeInstanceOf(Error);
    const data = tx.order.create.mock.calls[0]?.[0].data;
    expect(data.status).toBe('PENDING');
    expect(data.trackingToken).toBeNull();
  });
});

describe('requests tray list', () => {
  function listPrisma() {
    const findMany = vi.fn().mockResolvedValue([]);
    const count = vi.fn().mockResolvedValue(0);
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1' }) },
      order: { findMany, count },
      $transaction: vi.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
    } as unknown as PrismaClient;
    return { prisma, findMany };
  }

  it('accepts only the three tray views', () => {
    expect(orderListSchema.parse({ requests: 'pending' }).requests).toBe('pending');
    expect(orderListSchema.safeParse({ requests: 'all' }).success).toBe(false);
  });

  it('lists pending requests oldest first and ignores kitchen/status/grouping', async () => {
    const { prisma, findMany } = listPrisma();
    await new PrismaOrderRepository(prisma).list('user-1', {
      businessId: 'business-1',
      page: 1,
      limit: 100,
      requests: 'pending',
      kitchen: true,
      groupTables: true,
      status: 'READY',
    });
    const query = findMany.mock.calls[0]?.[0];
    expect(query.where.status).toBe('PENDING_APPROVAL');
    expect(query.where.AND).toBeUndefined();
    expect(query.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
  });

  it('history shows the latest decisions first', async () => {
    const { prisma, findMany } = listPrisma();
    const repository = new PrismaOrderRepository(prisma);
    await repository.list('user-1', {
      businessId: 'business-1',
      page: 1,
      limit: 20,
      requests: 'approved',
    });
    await repository.list('user-1', {
      businessId: 'business-1',
      page: 1,
      limit: 20,
      requests: 'rejected',
    });
    expect(findMany.mock.calls[0]?.[0].where).toMatchObject({
      source: 'PUBLIC',
      approvedAt: { not: null },
    });
    expect(findMany.mock.calls[0]?.[0].orderBy).toEqual([{ approvedAt: 'desc' }, { id: 'desc' }]);
    expect(findMany.mock.calls[1]?.[0].where).toMatchObject({ status: 'REJECTED' });
    expect(findMany.mock.calls[1]?.[0].orderBy).toEqual([{ rejectedAt: 'desc' }, { id: 'desc' }]);
  });
});

describe('accept / reject a request', () => {
  function decisionPrisma(changedCount = 1) {
    const tx = {
      order: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'order-1',
          businessId: 'business-1',
          orderNumber: 1247,
          status: 'PENDING_APPROVAL',
          tableSessionId: null,
          _count: { statusHistory: 1 },
          statusHistory: [{ createdAt: CREATED_AT }],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: changedCount }),
      },
      orderStatusHistory: { create: vi.fn() },
      tableSession: { updateMany: vi.fn() },
      loyaltyReward: {
        findFirst: vi.fn().mockResolvedValue({ id: 'reward-1' }),
        update: vi.fn(),
      },
      loyaltyStamp: { findFirst: vi.fn().mockResolvedValue(null) },
      customerDiscount: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
    } as unknown as PrismaClient;
    return { prisma, tx };
  }

  it('accepting sends a public-link order to the kitchen, only if it is still pending', async () => {
    vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockImplementation(() => 0);
    const { prisma, tx } = decisionPrisma();
    const update = await new PrismaOrderRepository(prisma).approve('user-1', 'order-1');
    expect(update).toMatchObject({ status: 'PENDING', orderNumber: 1247, statusRevision: 2 });
    expect(tx.order.updateMany.mock.calls[0]?.[0].where).toMatchObject({
      status: 'PENDING_APPROVAL',
    });
    expect(tx.tableSession.updateMany).not.toHaveBeenCalled();
    expect(tx.customerDiscount.updateMany).not.toHaveBeenCalled();
  });

  it('rejecting keeps the order, stores the reason and gives back the reward and discount', async () => {
    vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockImplementation(() => 0);
    const { prisma, tx } = decisionPrisma();
    await new PrismaOrderRepository(prisma).reject(
      'user-1',
      'order-1',
      'Productos no disponibles. Se acabó el pozole.',
    );
    expect(tx.order.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'REJECTED',
      rejectedByUserId: 'user-1',
      rejectedReason: 'Productos no disponibles. Se acabó el pozole.',
    });
    expect(tx.loyaltyReward.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'reward-1' } }),
    );
    expect(tx.customerDiscount.updateMany).toHaveBeenCalledWith({
      where: { businessId: 'business-1', usedOrderId: 'order-1', status: 'USED' },
      data: { status: 'AVAILABLE', usedAt: null, usedOrderId: null },
    });
  });

  it('when someone else answered first, the second decision fails with 409', async () => {
    const { prisma, tx } = decisionPrisma(0);
    const error = await new PrismaOrderRepository(prisma)
      .reject('user-2', 'order-1', null)
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(OrderInvalidStatusTransitionError);
    expect((error as OrderInvalidStatusTransitionError).statusCode).toBe(409);
    expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    expect(tx.customerDiscount.updateMany).not.toHaveBeenCalled();
  });
});

describe('customer tracking', () => {
  function trackingPrisma(row: Record<string, unknown> | null) {
    const findUnique = vi.fn().mockResolvedValue(row);
    return {
      prisma: { order: { findUnique } } as unknown as PrismaClient,
      findUnique,
    };
  }
  const token = 'a'.repeat(43);
  const base = {
    orderNumber: 1247,
    fulfillmentType: 'PICKUP',
    createdAt: CREATED_AT,
    approvedAt: null,
    rejectedAt: null,
    rejectedReason: null,
    cancelledAt: null,
    cancelledReason: null,
    business: { name: 'Fonda Lupita' },
  };

  it('looks the order up by the hash of the key and reports it under review', async () => {
    const { prisma, findUnique } = trackingPrisma({ ...base, status: 'PENDING_APPROVAL' });
    const tracking = await new GetOrderTracking(new PrismaOrderRepository(prisma)).execute(token);
    expect(findUnique.mock.calls[0]?.[0].where).toEqual({ trackingToken: hashToken(token) });
    expect(tracking).toMatchObject({ state: 'REVIEWING', orderNumber: 1247, decidedAt: null });
  });

  it('reports the rejection reason the restaurant gave', async () => {
    const rejectedAt = new Date('2026-12-04T18:05:00.000Z');
    const { prisma } = trackingPrisma({
      ...base,
      status: 'REJECTED',
      rejectedAt,
      rejectedReason: 'Negocio temporalmente saturado',
    });
    await expect(new PrismaOrderRepository(prisma).findTracking(token)).resolves.toMatchObject({
      state: 'REJECTED',
      decidedAt: rejectedAt,
      reason: 'Negocio temporalmente saturado',
    });
  });

  it('answers not found for unknown or malformed keys without touching the database', async () => {
    const { prisma, findUnique } = trackingPrisma(null);
    const useCase = new GetOrderTracking(new PrismaOrderRepository(prisma));
    await expect(useCase.execute('nope')).rejects.toMatchObject({ statusCode: 404 });
    expect(findUnique).not.toHaveBeenCalled();
    await expect(useCase.execute(token)).rejects.toMatchObject({ statusCode: 404 });
  });
});
