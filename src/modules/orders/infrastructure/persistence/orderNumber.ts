import type { Prisma } from '@prisma/client';

/**
 * Siguiente número de pedido del negocio (máximo + 1), seguro con pedidos simultáneos.
 *
 * `@@unique([businessId, orderNumber])` evita duplicados, pero leer el máximo y sumar uno sin
 * coordinar hace que dos pedidos al mismo tiempo calculen el mismo número y uno falle con P2002
 * (500 para el cliente). Antes de leer el máximo se toma un candado de la transacción por
 * negocio: el segundo pedido espera a que el primero confirme y entonces lee su número ya
 * guardado (READ COMMITTED ve lo confirmado en cada sentencia). El candado se libera solo al
 * terminar la transacción y no afecta a otros negocios ni a otras lecturas.
 *
 * Debe llamarse lo más tarde posible dentro de la transacción: el candado dura hasta el final.
 */
export async function nextOrderNumber(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('order-number'), hashtext(${businessId}))`;
  const last = await tx.order.aggregate({
    where: { businessId },
    _max: { orderNumber: true },
  });
  return (last._max.orderNumber ?? 0) + 1;
}
