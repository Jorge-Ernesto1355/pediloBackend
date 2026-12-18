import { Prisma, PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';
import { isTransientDbError } from './transientDbError.js';
import { hashToken } from '@/modules/delivery/domain/deliveryTokens.js';
import {
  publicTrackingTokenFor,
  storedPublicIdempotencyKey,
} from '../../domain/publicOrderKeys.js';

// Crear un pedido del restaurante no debe fallar por un tropiezo pasajero de la base de datos
// (choque entre transacciones, conexión caída): se repite solo y sin duplicar.

function product() {
  return {
    id: 'taco',
    businessId: 'business-1',
    categoryId: 'category-1',
    name: 'Taco de asada',
    price: new Prisma.Decimal(30),
    isAvailable: true,
    optionGroups: [],
    recipeItems: [],
  };
}

function orderRow() {
  const date = new Date('2026-11-29T18:00:00.000Z');
  return {
    id: 'order-1',
    businessId: 'business-1',
    customerId: null,
    orderNumber: 7,
    status: 'PENDING' as const,
    source: 'RESTAURANT' as 'RESTAURANT' | 'PUBLIC',
    subtotal: new Prisma.Decimal(30),
    total: new Prisma.Decimal(30),
    discountAmount: new Prisma.Decimal(0),
    loyaltyDiscountAmount: new Prisma.Decimal(0),
    version: 1,
    customerName: null,
    customerPhone: null,
    notes: null,
    fulfillmentType: 'DINE_IN' as const,
    tableId: null,
    loyaltyReward: null,
    createdAt: date,
    updatedAt: date,
    items: [
      {
        id: 'item-1',
        productId: 'taco',
        productName: 'Taco de asada',
        unitPrice: new Prisma.Decimal(30),
        unitPriceOriginal: new Prisma.Decimal(30),
        unitPriceFinal: new Prisma.Decimal(30),
        discountAmount: new Prisma.Decimal(0),
        quantity: 1,
        subtotal: new Prisma.Decimal(30),
        options: [],
        removedIngredients: [],
      },
    ],
    statusHistory: [{ status: 'PENDING' as const, createdAt: date }],
  };
}

function dbError(code: string) {
  return new Prisma.PrismaClientKnownRequestError('db hiccup', {
    code,
    clientVersion: 'test',
  });
}

/** `$transaction` falla con `failures` (en orden) y luego guarda el pedido. */
function createPrisma(failures: unknown[], existingByKey: ReturnType<typeof orderRow> | null = null) {
  const row = orderRow();
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    business: { findUnique: vi.fn().mockResolvedValue({ id: 'business-1' }) },
    inventorySettings: { findUnique: vi.fn().mockResolvedValue(null) },
    product: { findMany: vi.fn().mockResolvedValue([product()]) },
    order: {
      aggregate: vi.fn().mockResolvedValue({ _max: { orderNumber: 6 } }),
      create: vi.fn().mockResolvedValue({ id: row.id, createdAt: row.createdAt }),
    },
    orderItem: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    orderStatusHistory: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const pending = [...failures];
  const prisma = {
    // Lo que solo se lee va fuera de la transacción.
    business: tx.business,
    product: tx.product,
    inventorySettings: tx.inventorySettings,
    user: { findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1' }) },
    $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => {
      const failure = pending.shift();
      return failure ? Promise.reject(failure) : callback(tx);
    }),
    order: {
      findUnique: vi.fn((args: { where: Record<string, unknown> }) =>
        Promise.resolve('businessId_idempotencyKey' in args.where ? existingByKey : row),
      ),
    },
  } as unknown as PrismaClient & {
    $transaction: ReturnType<typeof vi.fn>;
  };
  return { tx, prisma };
}

const input = {
  customer: { name: null, phone: null },
  items: [{ productId: 'taco', quantity: 1 }],
};
const KEY = 'retry-key-0123456789abcdef';

describe('isTransientDbError', () => {
  it('treats write conflicts, dropped connections and pool timeouts as transient', () => {
    for (const code of ['P2034', 'P1001', 'P1017', 'P2024', 'P2028']) {
      expect(isTransientDbError(dbError(code))).toBe(true);
    }
  });

  it('does not retry data errors or plain exceptions', () => {
    expect(isTransientDbError(dbError('P2002'))).toBe(false);
    expect(isTransientDbError(dbError('P2025'))).toBe(false);
    expect(isTransientDbError(new Error('boom'))).toBe(false);
  });
});

describe('PrismaOrderRepository create retry on transient DB errors', () => {
  it('retries the whole order after a write conflict and returns the saved order', async () => {
    const { tx, prisma } = createPrisma([dbError('P2034')]);

    const result = await new PrismaOrderRepository(prisma).createForRestaurant(
      'user-1',
      'business-1',
      input,
      KEY,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.order.create).toHaveBeenCalledTimes(1);
    expect(result.toJSON().id).toBe('order-1');
  });

  it('returns the order the first attempt already saved instead of creating another', async () => {
    // La conexión se cayó al confirmar: el pedido sí quedó guardado con la llave.
    const { tx, prisma } = createPrisma([dbError('P1017')]);
    const saved = orderRow();
    let lookups = 0;
    (prisma.order.findUnique as ReturnType<typeof vi.fn>).mockImplementation(
      (args: { where: Record<string, unknown> }) => {
        if (!('businessId_idempotencyKey' in args.where)) return Promise.resolve(saved);
        lookups += 1;
        // 1ª consulta (antes del primer intento): no existe; 2ª (antes del reintento): ya existe.
        return Promise.resolve(lookups === 1 ? null : saved);
      },
    );

    const result = await new PrismaOrderRepository(prisma).createForRestaurant(
      'user-1',
      'business-1',
      input,
      KEY,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(result.toJSON().id).toBe('order-1');
  });

  it('gives up after two retries and surfaces the error', async () => {
    const { prisma } = createPrisma([dbError('P2034'), dbError('P2034'), dbError('P2034')]);

    await expect(
      new PrismaOrderRepository(prisma).createForRestaurant('user-1', 'business-1', input, KEY),
    ).rejects.toMatchObject({ code: 'P2034' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('never retries without an idempotency key (it could duplicate the order)', async () => {
    const { prisma } = createPrisma([dbError('P2034')]);

    await expect(
      new PrismaOrderRepository(prisma).createForRestaurant('user-1', 'business-1', input),
    ).rejects.toMatchObject({ code: 'P2034' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not retry a validation error', async () => {
    const { prisma, tx } = createPrisma([]);
    tx.product.findMany.mockResolvedValue([]);

    await expect(
      new PrismaOrderRepository(prisma).createForRestaurant('user-1', 'business-1', input, KEY),
    ).rejects.toBeDefined();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('PrismaOrderRepository public order with idempotency key', () => {
  const PUBLIC_KEY = 'public-key-0123456789abcdef0123456789';

  it('stores only the hash of the key and derives the tracking token from it', async () => {
    const { tx, prisma } = createPrisma([]);

    const result = await new PrismaOrderRepository(prisma).create('business-1', input, PUBLIC_KEY);

    const data = tx.order.create.mock.calls[0]![0].data;
    expect(data.idempotencyKey).toBe(storedPublicIdempotencyKey(PUBLIC_KEY));
    expect(data.idempotencyKey).not.toContain(PUBLIC_KEY);
    expect(data.trackingToken).toBe(hashToken(publicTrackingTokenFor(PUBLIC_KEY)));
    expect(result.toJSON().trackingToken).toBe(publicTrackingTokenFor(PUBLIC_KEY));
  });

  it('a retry that finds the saved order returns it with the same tracking token', async () => {
    const saved = { ...orderRow(), source: 'PUBLIC' as const };
    const { tx, prisma } = createPrisma([], saved);

    const result = await new PrismaOrderRepository(prisma).create('business-1', input, PUBLIC_KEY);

    expect(tx.order.create).not.toHaveBeenCalled();
    expect(prisma.order.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          businessId_idempotencyKey: {
            businessId: 'business-1',
            idempotencyKey: storedPublicIdempotencyKey(PUBLIC_KEY),
          },
        },
      }),
    );
    expect(result.toJSON().id).toBe('order-1');
    expect(result.toJSON().trackingToken).toBe(publicTrackingTokenFor(PUBLIC_KEY));
  });

  it('without a key keeps the old behaviour: random token, no lookup', async () => {
    const { tx, prisma } = createPrisma([]);

    await new PrismaOrderRepository(prisma).create('business-1', input);

    const data = tx.order.create.mock.calls[0]![0].data;
    expect(data.idempotencyKey ?? null).toBeNull();
    expect(data.trackingToken).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('PrismaOrderRepository order taken offline (placedAt)', () => {
  const placedAt = new Date('2026-12-08T14:05:00.000Z');

  it('saves a staff order and its first status with the time it was taken', async () => {
    const { tx, prisma } = createPrisma([]);

    await new PrismaOrderRepository(prisma).createForRestaurant(
      'user-1',
      'business-1',
      { ...input, placedAt },
      KEY,
    );

    const data = tx.order.create.mock.calls[0]![0].data;
    expect(data.createdAt).toEqual(placedAt);
    expect(tx.orderStatusHistory.createMany.mock.calls[0]![0].data[0].createdAt).toEqual(
      placedAt,
    );
  });

  it('keeps the arrival time when there is no placedAt', async () => {
    const { tx, prisma } = createPrisma([]);

    await new PrismaOrderRepository(prisma).createForRestaurant('user-1', 'business-1', input, KEY);

    const data = tx.order.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('createdAt');
    expect(tx.orderStatusHistory.createMany.mock.calls[0]![0].data[0]).not.toHaveProperty(
      'createdAt',
    );
  });

  it('ignores placedAt on public orders', async () => {
    const { tx, prisma } = createPrisma([]);

    await new PrismaOrderRepository(prisma).create('business-1', { ...input, placedAt });

    const data = tx.order.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('createdAt');
  });
});
