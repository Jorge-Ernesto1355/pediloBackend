import { Prisma, PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';
import { orderEventHub } from '../sse/OrderEventHub.js';
import { orderListSchema } from '../../presentation/http/order.schemas.js';

// Tablero de cocina: listado de pedidos activos y "Entregar pedido".

function orderRow(overrides: Record<string, unknown> = {}) {
  const date = new Date('2026-11-29T18:00:00.000Z');
  return {
    id: 'order-1',
    businessId: 'business-1',
    customerId: null,
    orderNumber: 12,
    status: 'READY' as const,
    source: 'RESTAURANT' as const,
    subtotal: new Prisma.Decimal(60),
    total: new Prisma.Decimal(60),
    version: 1,
    customerName: null,
    customerPhone: null,
    notes: null,
    fulfillmentType: 'DINE_IN' as const,
    handedOverAt: null as Date | null,
    createdAt: date,
    updatedAt: date,
    items: [],
    statusHistory: [{ status: 'PENDING' as const, createdAt: date }],
    ...overrides,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('kitchen board list', () => {
  it('accepts kitchen=true as a strict boolean flag', () => {
    expect(orderListSchema.parse({ kitchen: 'true' }).kitchen).toBe(true);
    expect(orderListSchema.parse({ kitchen: 'false' }).kitchen).toBe(false);
    expect(orderListSchema.safeParse({ kitchen: 'yes' }).success).toBe(false);
  });

  it('lists active orders (READY only while not handed over), oldest first, ungrouped', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const count = vi.fn().mockResolvedValue(0);
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1', business: null }),
      },
      order: { findMany, count },
      $transaction: vi.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
    } as unknown as PrismaClient;

    await new PrismaOrderRepository(prisma).list('user-1', {
      businessId: 'business-1',
      page: 1,
      limit: 100,
      kitchen: true,
      groupTables: true,
      status: 'CANCELLED',
    });

    const query = findMany.mock.calls[0]?.[0];
    expect(query.orderBy).toEqual({ createdAt: 'asc' });
    expect(query.where.status).toBeUndefined();
    expect(query.where.AND).toEqual([
      {
        OR: [{ status: { in: ['PENDING', 'PREPARING'] } }, { status: 'READY', handedOverAt: null }],
      },
    ]);
  });
});

describe('hand over (Entregar pedido)', () => {
  function createPrisma(existing: ReturnType<typeof orderRow> | null, changedCount = 1) {
    const updateMany = vi.fn().mockResolvedValue({ count: changedCount });
    const findFirst = vi.fn().mockResolvedValue(existing);
    const prisma = { order: { findFirst, updateMany } } as unknown as PrismaClient;
    return { prisma, updateMany, findFirst };
  }

  it('marks a READY order as handed over without changing its status and notifies screens', async () => {
    const existing = orderRow();
    const { prisma, updateMany, findFirst } = createPrisma(existing);
    findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, handedOverAt: new Date() });
    const publish = vi.spyOn(orderEventHub, 'publishDeliveryUpdated').mockReturnValue(1);

    const order = await new PrismaOrderRepository(prisma).handOver('user-1', 'order-1');

    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'order-1', status: 'READY', handedOverAt: null }),
      data: { handedOverAt: expect.any(Date), handedOverByUserId: 'user-1' },
    });
    expect(order?.toJSON().status).toBe('READY');
    expect(order?.toJSON().handedOverAt).toBeInstanceOf(Date);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', businessId: 'business-1' }),
    );
  });

  it('is idempotent when the order was already handed over', async () => {
    const existing = orderRow({ handedOverAt: new Date() });
    const { prisma, updateMany } = createPrisma(existing);

    const order = await new PrismaOrderRepository(prisma).handOver('user-1', 'order-1');

    expect(updateMany).not.toHaveBeenCalled();
    expect(order?.toJSON().handedOverAt).toBeInstanceOf(Date);
  });

  it.each([
    ['an order still preparing', orderRow({ status: 'PREPARING' })],
    ['a home delivery order', orderRow({ fulfillmentType: 'DELIVERY' })],
  ])('rejects %s', async (_label, existing) => {
    const { prisma, updateMany } = createPrisma(existing);

    await expect(
      new PrismaOrderRepository(prisma).handOver('user-1', 'order-1'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'ORDER_NOT_HANDOVERABLE' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects when another screen cancelled it in between', async () => {
    const existing = orderRow();
    const { prisma, findFirst } = createPrisma(existing, 0);
    findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ status: 'CANCELLED', handedOverAt: null });

    await expect(
      new PrismaOrderRepository(prisma).handOver('user-1', 'order-1'),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_HANDOVERABLE' });
  });

  it('returns null for an order outside the user business', async () => {
    const { prisma } = createPrisma(null);
    await expect(new PrismaOrderRepository(prisma).handOver('user-1', 'order-x')).resolves.toBe(
      null,
    );
  });
});

describe('fast path: Entrando → Preparando', () => {
  it('starts preparing with a single statement and publishes the change', async () => {
    const updatedAt = new Date('2026-11-29T18:05:00.000Z');
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([
        { id: 'order-1', businessId: 'business-1', orderNumber: 12, updatedAt, revision: 2 },
      ]);
    const $transaction = vi.fn();
    const prisma = { $queryRaw, $transaction } as unknown as PrismaClient;
    const publish = vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockReturnValue(1);

    const update = await new PrismaOrderRepository(prisma).updateStatus(
      'user-1',
      'order-1',
      'PREPARING',
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(update).toEqual({
      id: 'order-1',
      businessId: 'business-1',
      orderNumber: 12,
      status: 'PREPARING',
      updatedAt,
      statusRevision: 2,
      loyalty: null,
    });
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect($transaction).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', status: 'PREPARING', statusRevision: 2 }),
    );
  });

  it('falls back to the full path (exact errors) when the fast path does not apply', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    const $transaction = vi.fn().mockResolvedValue(null);
    const prisma = { $queryRaw, $transaction } as unknown as PrismaClient;

    await expect(
      new PrismaOrderRepository(prisma).updateStatus('user-1', 'order-1', 'PREPARING'),
    ).resolves.toBeNull();
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('other transitions keep the full path', async () => {
    const $queryRaw = vi.fn();
    const $transaction = vi.fn().mockResolvedValue(null);
    const prisma = { $queryRaw, $transaction } as unknown as PrismaClient;

    await new PrismaOrderRepository(prisma).updateStatus('user-1', 'order-1', 'READY');
    expect($queryRaw).not.toHaveBeenCalled();
    expect($transaction).toHaveBeenCalledTimes(1);
  });
});

describe('kitchen step back: Listo → Preparando', () => {
  function stepBackPrisma(existing: Record<string, unknown>) {
    const tx = {
      order: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'order-1',
          businessId: 'business-1',
          orderNumber: 12,
          status: 'READY',
          fulfillmentType: 'DINE_IN',
          customerId: null,
          total: new Prisma.Decimal(60),
          tableId: null,
          tableSessionId: null,
          handedOverAt: null,
          delivery: null,
          _count: { statusHistory: 3 },
          statusHistory: [{ createdAt: new Date('2026-11-29T18:10:00.000Z') }],
          ...existing,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      orderStatusHistory: { create: vi.fn().mockResolvedValue({}) },
      stockMovement: { findMany: vi.fn().mockResolvedValue([]) },
      loyaltyStamp: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)),
    } as unknown as PrismaClient;
    return { prisma, tx };
  }

  it('returns the consumed stock, voids the order stamp and keeps it only if not handed over', async () => {
    vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockReturnValue(1);
    const { prisma, tx } = stepBackPrisma({});

    const update = await new PrismaOrderRepository(prisma).updateStatus(
      'user-1',
      'order-1',
      'PREPARING',
    );

    expect(update).toMatchObject({ status: 'PREPARING', statusRevision: 4 });
    expect(tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'READY', handedOverAt: null }),
      }),
    );
    expect(tx.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orderId: 'order-1', type: 'CONSUMPTION' } }),
    );
    expect(tx.loyaltyStamp.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orderId: 'order-1' }) }),
    );
  });

  it('refuses an order already handed over to the customer', async () => {
    const { prisma, tx } = stepBackPrisma({ handedOverAt: new Date() });

    await expect(
      new PrismaOrderRepository(prisma).updateStatus('user-1', 'order-1', 'PREPARING'),
    ).rejects.toMatchObject({ code: 'ORDER_INVALID_STATUS_TRANSITION' });
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a delivery order whose courier is already on it', async () => {
    const { prisma, tx } = stepBackPrisma({
      fulfillmentType: 'DELIVERY',
      delivery: { id: 'delivery-1', status: 'ACCEPTED' },
    });

    await expect(
      new PrismaOrderRepository(prisma).updateStatus('user-1', 'order-1', 'PREPARING'),
    ).rejects.toMatchObject({ code: 'ORDER_INVALID_STATUS_TRANSITION' });
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });
});

describe('movimientos hechos sin internet (con su hora)', () => {
  function statusPrisma(lastChangeAt: Date) {
    const tx = {
      order: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'order-1',
          businessId: 'business-1',
          orderNumber: 12,
          status: 'PENDING',
          fulfillmentType: 'DINE_IN',
          customerId: null,
          total: new Prisma.Decimal(60),
          tableId: null,
          tableSessionId: null,
          handedOverAt: null,
          delivery: null,
          _count: { statusHistory: 1 },
          statusHistory: [{ createdAt: lastChangeAt }],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      orderStatusHistory: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)),
    } as unknown as PrismaClient;
    return { prisma, tx };
  }

  it('guarda la hora en que se movió (sin la ruta rápida)', async () => {
    vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockReturnValue(1);
    const changedAt = new Date('2026-11-29T18:20:00.000Z');
    const { prisma, tx } = statusPrisma(new Date('2026-11-29T18:00:00.000Z'));

    const update = await new PrismaOrderRepository(prisma).updateStatus(
      'user-1',
      'order-1',
      'PREPARING',
      {},
      { changedAt },
    );

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(update?.updatedAt).toEqual(changedAt);
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', status: 'PREPARING', createdAt: changedAt },
    });
  });

  it('nunca queda antes del cambio anterior', async () => {
    vi.spyOn(orderEventHub, 'publishOrderStatusUpdated').mockReturnValue(1);
    const last = new Date('2026-11-29T18:30:00.000Z');
    const { prisma } = statusPrisma(last);

    const update = await new PrismaOrderRepository(prisma).updateStatus(
      'user-1',
      'order-1',
      'PREPARING',
      {},
      { changedAt: new Date('2026-11-29T18:20:00.000Z') },
    );

    expect(update?.updatedAt).toEqual(new Date(last.getTime() + 1));
  });

  it('entregado sin internet queda con la hora en que se entregó', async () => {
    const existing = orderRow();
    const handedOverAt = new Date('2026-11-29T18:40:00.000Z');
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, handedOverAt });
    const prisma = { order: { findFirst, updateMany } } as unknown as PrismaClient;
    vi.spyOn(orderEventHub, 'publishDeliveryUpdated').mockReturnValue(1);

    await new PrismaOrderRepository(prisma).handOver('user-1', 'order-1', handedOverAt);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { handedOverAt, handedOverByUserId: 'user-1' } }),
    );
  });
});
