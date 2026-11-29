-- Reversión de 20261127090000_add_order_cancellation.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261127090000_add_order_cancellation/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: quién canceló cada pedido, cuándo y el motivo. Los pedidos siguen CANCELLED.

BEGIN;

ALTER TABLE "Order"
  DROP COLUMN IF EXISTS "cancelledAt",
  DROP COLUMN IF EXISTS "cancelledByUserId",
  DROP COLUMN IF EXISTS "cancelledReason";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261127090000_add_order_cancellation';

COMMIT;
