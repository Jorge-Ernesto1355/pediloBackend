import { Prisma, PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';

// "Semi dorado": el comentario de cocina viaja con el renglón del pedido.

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

function orderRow(notes: string | null) {
  const date = new Date('2026-12-04T18:00:00.000Z');
  return {
    id: 'order-1',
    businessId: 'business-1',
    customerId: null,
    orderNumber: 7,
    status: 'PENDING' as const,
    source: 'RESTAURANT' as const,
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
        notes,
        options: [],
        removedIngredients: [],
      },
    ],
    statusHistory: [{ status: 'PENDING' as const, createdAt: date }],
  };
}

describe('PrismaOrderRepository item notes', () => {
  it('stores the kitchen comment on the order line and returns it', async () => {
    const row = orderRow('semi dorado');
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
      orderItemOption: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
      orderItemRemovedIngredient: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
      orderStatusHistory: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      customer: { upsert: vi.fn() },
    };
    const prisma = {
      business: tx.business,
      product: tx.product,
      user: { findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1' }) },
      $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
      order: { findUnique: vi.fn().mockResolvedValue(row) },
    } as unknown as PrismaClient;

    const result = await new PrismaOrderRepository(prisma).createForRestaurant(
      'user-1',
      'business-1',
      {
        customer: { name: null, phone: null },
        items: [
          { productId: 'taco', quantity: 1, notes: '  semi   dorado ' },
          { productId: 'taco', quantity: 1, notes: '   ' },
        ],
      },
    );

    const created = tx.orderItem.createMany.mock.calls[0]?.[0].data;
    expect(created[0]).toMatchObject({ notes: 'semi dorado' });
    expect(created[1]).toMatchObject({ notes: null });
    expect(result.toJSON().items[0]?.notes).toBe('semi dorado');
  });

  describe('editing an order', () => {
    function createUpdatePrisma(existing: ReturnType<typeof orderRow>) {
      const tx = {
        order: {
          findFirst: vi.fn().mockResolvedValue(existing),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        product: { findMany: vi.fn().mockResolvedValue([product()]) },
        orderItem: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          update: vi.fn().mockResolvedValue({}),
          create: vi.fn().mockResolvedValue({}),
        },
        orderItemOption: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        orderItemRemovedIngredient: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        orderModification: { create: vi.fn().mockResolvedValue({}) },
      };
      const prisma = {
        $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
        order: { findUnique: vi.fn().mockResolvedValue(existing) },
      } as unknown as PrismaClient;
      return { tx, prisma };
    }

    it('keeps the comment of an existing line when the edit omits it', async () => {
      const { tx, prisma } = createUpdatePrisma(orderRow('semi dorado'));

      await new PrismaOrderRepository(prisma).update('user-1', 'order-1', {
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'taco', quantity: 2 }],
      });

      expect(tx.orderItem.update.mock.calls[0]?.[0].data).not.toHaveProperty('notes');
    });

    it('replaces or clears the comment when the edit sends it', async () => {
      const { tx, prisma } = createUpdatePrisma(orderRow('semi dorado'));

      await new PrismaOrderRepository(prisma).update('user-1', 'order-1', {
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'taco', quantity: 1, notes: '' }],
      });

      expect(tx.orderItem.update.mock.calls[0]?.[0].data).toMatchObject({ notes: null });
    });
  });
});
