-- Reversión de 20261124130000_add_table_sessions.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261124130000_add_table_sessions/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- ADVERTENCIA (pérdida de datos): borra cuentas de mesa y comensales, y los datos de mesa,
-- aprobación y rechazo de los pedidos. Los pedidos que esperaban aprobación o fueron
-- rechazados quedan como CANCELADOS (nunca llegaron a cocina ni sumaron a ventas).

BEGIN;

ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_tableId_fkey";
ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_tableSessionId_fkey";
ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_dinerSessionId_fkey";
DROP INDEX IF EXISTS "Order_tableSessionId_status_idx";
DROP INDEX IF EXISTS "Order_dinerSessionId_status_idx";
DROP INDEX IF EXISTS "Order_tableId_idx";
ALTER TABLE "Order"
  DROP COLUMN "approvedAt",
  DROP COLUMN "approvedByUserId",
  DROP COLUMN "dinerSessionId",
  DROP COLUMN "rejectedAt",
  DROP COLUMN "rejectedByUserId",
  DROP COLUMN "rejectedReason",
  DROP COLUMN "tableId",
  DROP COLUMN "tableSessionId";

DROP TABLE "diner_sessions";
DROP TABLE "table_sessions";
DROP TYPE "TableSessionStatus";

-- PostgreSQL no permite quitar valores de un enum: se recrea el tipo.
ALTER TYPE "OrderStatus" RENAME TO "OrderStatus_old";
CREATE TYPE "OrderStatus" AS ENUM (
  'PENDING', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
);

ALTER TABLE "Order"
  ALTER COLUMN "status" TYPE "OrderStatus"
  USING (
    CASE "status"::text
      WHEN 'PENDING_APPROVAL' THEN 'CANCELLED'
      WHEN 'REJECTED' THEN 'CANCELLED'
      ELSE "status"::text
    END
  )::"OrderStatus";

ALTER TABLE "OrderStatusHistory"
  ALTER COLUMN "status" TYPE "OrderStatus"
  USING (
    CASE "status"::text
      WHEN 'PENDING_APPROVAL' THEN 'CANCELLED'
      WHEN 'REJECTED' THEN 'CANCELLED'
      ELSE "status"::text
    END
  )::"OrderStatus";

DROP TYPE "OrderStatus_old";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261124130000_add_table_sessions';

COMMIT;
