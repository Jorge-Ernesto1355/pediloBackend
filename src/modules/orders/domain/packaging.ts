import type { OrderFulfillmentType } from './entities/Order.js';

/**
 * Desechables: los pedidos para llevar y a domicilio cobran el desechable de cada producto. En
 * mesa nunca (el cliente come ahí), aunque el negocio tenga el cobro activo.
 */
export function packagingApplies(input: {
  enabled: boolean;
  fulfillmentType: OrderFulfillmentType;
  isTableOrder: boolean;
}): boolean {
  return input.enabled && !input.isTableOrder && input.fulfillmentType !== 'DINE_IN';
}

/** Desechable por pieza: el del producto o, si no tiene, el de su categoría. */
export function packagingUnitPrice(
  productPrice: number | null | undefined,
  categoryPrice: number | null | undefined,
): number {
  const price = productPrice ?? categoryPrice ?? 0;
  return Number.isFinite(price) && price > 0 ? round2(price) : 0;
}

/**
 * Lo que se cobra de desechables: pieza × cantidad de cada renglón. Si el personal quitó el
 * cobro es 0, pero los renglones conservan su desechable para que la cocina sepa cuántos empacar.
 */
export function packagingFee(
  items: readonly { packagingUnitPrice: number; quantity: number }[],
  waived: boolean,
): number {
  if (waived) return 0;
  return round2(items.reduce((sum, item) => sum + item.packagingUnitPrice * item.quantity, 0));
}

/** Piezas que llevan desechable (para la comanda: cuántos empacar). */
export function packagingCount(
  items: readonly { packagingUnitPrice: number; quantity: number }[],
): number {
  return items.reduce((sum, item) => sum + (item.packagingUnitPrice > 0 ? item.quantity : 0), 0);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
