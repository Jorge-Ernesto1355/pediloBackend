import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { returnStockForOrder, type Tx } from './stockLedger.js';

// Cocina regresa un pedido de Listo a Preparando: vuelve exactamente lo que se descontó.

function txWith(movements: { id: string; ingredientId: string; quantity: number }[]) {
  const tx = {
    stockMovement: {
      findMany: vi.fn().mockResolvedValue(
        movements.map((movement) => ({
          ...movement,
          businessId: 'business-1',
          quantity: new Prisma.Decimal(movement.quantity),
        })),
      ),
      delete: vi.fn().mockResolvedValue({}),
    },
    ingredient: { update: vi.fn().mockResolvedValue({}) },
    // Alertas apagadas: esta prueba es sobre las cantidades.
    inventorySettings: {
      findUnique: vi.fn().mockResolvedValue({
        alertsEnabled: false,
        defaultLowStockPercent: new Prisma.Decimal(20),
        consumptionAlertPercent: new Prisma.Decimal(20),
        consumptionWindowHours: 24,
        blockMode: 'NONE',
      }),
    },
  };
  return tx;
}

describe('returnStockForOrder', () => {
  it('gives back the recorded quantities and removes the consumption movements', async () => {
    const tx = txWith([
      { id: 'm1', ingredientId: 'cheese', quantity: -0.25 },
      { id: 'm2', ingredientId: 'tortilla', quantity: -3 },
    ]);

    await returnStockForOrder(tx as unknown as Tx, 'order-1');

    expect(tx.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orderId: 'order-1', type: 'CONSUMPTION' } }),
    );
    const increments = tx.ingredient.update.mock.calls.map(([args]) => [
      args.where.id,
      args.data.stock.increment.toNumber(),
    ]);
    expect(increments).toEqual([
      ['cheese', 0.25],
      ['tortilla', 3],
    ]);
    expect(tx.stockMovement.delete.mock.calls.map(([args]) => args.where.id)).toEqual(['m1', 'm2']);
  });

  it('does nothing for an order that consumed nothing', async () => {
    const tx = txWith([]);
    await expect(returnStockForOrder(tx as unknown as Tx, 'order-1')).resolves.toEqual([]);
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });
});
