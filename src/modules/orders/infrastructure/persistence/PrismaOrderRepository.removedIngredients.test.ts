import { Prisma, PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaOrderRepository } from './PrismaOrderRepository.js';

// "Sin cebolla": los ingredientes quitados viajan con el renglón del pedido, nunca con el
// producto ni con su receta.

const recipeItems = [
  { ingredientId: 'onion', ingredient: { name: 'Cebolla' } },
  { ingredientId: 'beef', ingredient: { name: 'Carne asada' } },
];

function product() {
  return {
    id: 'taco',
    businessId: 'business-1',
    categoryId: 'category-1',
    name: 'Taco de asada',
    price: new Prisma.Decimal(30),
    isAvailable: true,
    optionGroups: [],
    recipeItems,
  };
}

function orderRow(removedIngredients: { ingredientId: string; name: string }[]) {
  const date = new Date('2026-11-29T18:00:00.000Z');
  return {
    id: 'order-1',
    businessId: 'business-1',
    customerId: null,
    orderNumber: 7,
    status: 'PENDING' as const,
    source: 'RESTAURANT' as const,
    subtotal: new Prisma.Decimal(60),
    total: new Prisma.Decimal(60),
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
        quantity: 2,
        subtotal: new Prisma.Decimal(60),
        options: [],
        removedIngredients: removedIngredients.map((removed, index) => ({
          id: `removed-${index}`,
          orderItemId: 'item-1',
          ...removed,
        })),
      },
    ],
    statusHistory: [{ status: 'PENDING' as const, createdAt: date }],
  };
}

function createPrisma(row: ReturnType<typeof orderRow>) {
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
  return { tx, prisma };
}

describe('PrismaOrderRepository removed ingredients', () => {
  it('stores the removed recipe ingredients on the order line and returns them', async () => {
    const row = orderRow([{ ingredientId: 'onion', name: 'Cebolla' }]);
    const { tx, prisma } = createPrisma(row);

    const result = await new PrismaOrderRepository(prisma).createForRestaurant(
      'user-1',
      'business-1',
      {
        customer: { name: null, phone: null },
        items: [{ productId: 'taco', quantity: 2, removedIngredientIds: ['onion', 'onion'] }],
      },
    );

    const created = tx.orderItem.createMany.mock.calls[0]?.[0].data[0];
    expect(created).toMatchObject({ productId: 'taco', quantity: 2, unitPrice: 30 });
    expect(tx.orderItemRemovedIngredient.createMany).toHaveBeenCalledWith({
      data: [{ ingredientId: 'onion', name: 'Cebolla', orderItemId: created.id }],
    });
    expect(result.toJSON().items[0]?.removedIngredients).toEqual([
      { ingredientId: 'onion', name: 'Cebolla' },
    ]);
  });

  it('rejects an ingredient that is not in the product recipe', async () => {
    const { tx, prisma } = createPrisma(orderRow([]));

    await expect(
      new PrismaOrderRepository(prisma).createForRestaurant('user-1', 'business-1', {
        customer: { name: null, phone: null },
        items: [{ productId: 'taco', quantity: 1, removedIngredientIds: ['cheese'] }],
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'ORDER_INVALID_REMOVED_INGREDIENTS' });
    expect(tx.order.create).not.toHaveBeenCalled();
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
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        orderModification: { create: vi.fn().mockResolvedValue({}) },
      };
      const prisma = {
        $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
        order: { findUnique: vi.fn().mockResolvedValue(existing) },
      } as unknown as PrismaClient;
      return { tx, prisma };
    }

    it('keeps the removed ingredients of an existing line when the edit omits them', async () => {
      const existing = orderRow([{ ingredientId: 'onion', name: 'Cebolla' }]);
      const { tx, prisma } = createUpdatePrisma(existing);

      await new PrismaOrderRepository(prisma).update('user-1', 'order-1', {
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'taco', quantity: 3 }],
      });

      expect(tx.orderItemRemovedIngredient.deleteMany).not.toHaveBeenCalled();
      expect(tx.orderItemRemovedIngredient.createMany).not.toHaveBeenCalled();
      const changes = tx.orderModification.create.mock.calls[0]?.[0].data.changes;
      expect(changes.after.items[0].removedIngredients).toEqual([
        { ingredientId: 'onion', name: 'Cebolla' },
      ]);
    });

    it('replaces options and removed ingredients of all kept lines in one pass', async () => {
      const existing = orderRow([{ ingredientId: 'onion', name: 'Cebolla' }]);
      existing.items.push({ ...existing.items[0]!, id: 'item-2', removedIngredients: [] });
      const { tx, prisma } = createUpdatePrisma(existing);

      await new PrismaOrderRepository(prisma).update('user-1', 'order-1', {
        expectedVersion: 1,
        items: [
          { id: 'item-1', productId: 'taco', quantity: 2, removedIngredientIds: ['beef'] },
          { id: 'item-2', productId: 'taco', quantity: 1 },
        ],
      });

      // Una consulta por tabla para todo el pedido, no una por renglón.
      expect(tx.orderItemOption.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.orderItemOption.deleteMany).toHaveBeenCalledWith({
        where: { orderItemId: { in: ['item-1', 'item-2'] } },
      });
      // Sin opciones elegidas no se inserta nada.
      expect(tx.orderItemOption.createMany).not.toHaveBeenCalled();
      // Solo el renglón que mandó ingredientes quitados los reemplaza; el otro conserva los suyos.
      expect(tx.orderItemRemovedIngredient.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.orderItemRemovedIngredient.deleteMany).toHaveBeenCalledWith({
        where: { orderItemId: { in: ['item-1'] } },
      });
      expect(tx.orderItemRemovedIngredient.createMany).toHaveBeenCalledWith({
        data: [{ orderItemId: 'item-1', ingredientId: 'beef', name: 'Carne asada' }],
      });
      expect(tx.orderItem.update).toHaveBeenCalledTimes(2);
    });

    it('replaces the removed ingredients of a line when the edit sends them', async () => {
      const existing = orderRow([{ ingredientId: 'onion', name: 'Cebolla' }]);
      const { tx, prisma } = createUpdatePrisma(existing);

      await new PrismaOrderRepository(prisma).update('user-1', 'order-1', {
        expectedVersion: 1,
        items: [{ id: 'item-1', productId: 'taco', quantity: 2, removedIngredientIds: ['beef'] }],
      });

      expect(tx.orderItemRemovedIngredient.deleteMany).toHaveBeenCalledWith({
        where: { orderItemId: { in: ['item-1'] } },
      });
      expect(tx.orderItemRemovedIngredient.createMany).toHaveBeenCalledWith({
        data: [{ orderItemId: 'item-1', ingredientId: 'beef', name: 'Carne asada' }],
      });
    });
  });
});
