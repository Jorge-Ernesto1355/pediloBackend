import type { Prisma } from '@prisma/client';
import { orderedIds } from './orderedIds.js';

export type OrderCustomer = {
  id: string;
  isDisabled: boolean;
  /** true si este pedido creó al cliente (no existía ese teléfono en el negocio). */
  created: boolean;
};

/**
 * Guarda al cliente del pedido por teléfono, dentro de la transacción del pedido, en UNA sola
 * sentencia: lo crea si no existe y, si ya existía, lo devuelve sin modificarlo (nombre y
 * `updatedAt` quedan igual, como hacía `upsert` con `update: {}`, que Prisma resolvía con tres
 * lecturas seguidas). No bloquea la fila del cliente.
 *
 * Si otro pedido acaba de crear el mismo teléfono y aún no se veía al empezar la sentencia, la
 * inserción no hace nada y la lectura tampoco lo encuentra: en ese caso se lee de nuevo (ya está
 * confirmado) y el cliente cuenta como existente.
 */
export async function saveOrderCustomer(
  tx: Prisma.TransactionClient,
  businessId: string,
  customer: { name?: string | null; phone: string },
  now = new Date(),
): Promise<OrderCustomer> {
  const [id] = orderedIds(1, now.getTime());
  const rows = await tx.$queryRaw<OrderCustomer[]>`
    WITH inserted AS (
      INSERT INTO "Customer" ("id", "businessId", "name", "phone", "createdAt", "updatedAt")
      VALUES (${id}, ${businessId}, ${customer.name ?? null}, ${customer.phone}, ${now}, ${now})
      ON CONFLICT ("businessId", "phone") DO NOTHING
      RETURNING "id", "isDisabled"
    )
    SELECT "id", "isDisabled", true AS "created" FROM inserted
    UNION ALL
    SELECT "id", "isDisabled", false AS "created" FROM "Customer"
    WHERE "businessId" = ${businessId}
      AND "phone" = ${customer.phone}
      AND NOT EXISTS (SELECT 1 FROM inserted)`;
  if (rows[0]) return rows[0];
  const existing = await tx.customer.findUniqueOrThrow({
    where: { businessId_phone: { businessId, phone: customer.phone } },
    select: { id: true, isDisabled: true },
  });
  return { ...existing, created: false };
}
