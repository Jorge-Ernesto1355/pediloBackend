import { describe, expect, it, vi } from 'vitest';
import { nextOrderNumber } from './orderNumber.js';

function fakeTx(max: number | null) {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async () => {
      calls.push('lock');
      return 1;
    }),
    order: {
      aggregate: vi.fn(async () => {
        calls.push('max');
        return { _max: { orderNumber: max } };
      }),
    },
  };
  return { tx, calls };
}

describe('nextOrderNumber', () => {
  it('toma el candado del negocio antes de leer el máximo', async () => {
    const { tx, calls } = fakeTx(41);
    await nextOrderNumber(tx as never, 'business-1');
    expect(calls).toEqual(['lock', 'max']);
  });

  it('devuelve el máximo + 1', async () => {
    expect(await nextOrderNumber(fakeTx(41).tx as never, 'business-1')).toBe(42);
  });

  it('empieza en 1 cuando el negocio no tiene pedidos', async () => {
    expect(await nextOrderNumber(fakeTx(null).tx as never, 'business-1')).toBe(1);
  });

  it('el candado es del negocio: lee solo sus pedidos', async () => {
    const { tx } = fakeTx(5);
    await nextOrderNumber(tx as never, 'business-9');
    expect(tx.order.aggregate).toHaveBeenCalledWith({
      where: { businessId: 'business-9' },
      _max: { orderNumber: true },
    });
  });
});
