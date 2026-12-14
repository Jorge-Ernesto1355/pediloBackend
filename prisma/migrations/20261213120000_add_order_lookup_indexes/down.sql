-- Reversión de 20261213120000_add_order_lookup_indexes.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261213120000_add_order_lookup_indexes/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla. Quitar también los tres @@index de prisma/schema.prisma.
--
-- Sin pérdida de datos: solo se quitan índices.

BEGIN;

DROP INDEX IF EXISTS "Order_customerId_idx";
DROP INDEX IF EXISTS "OrderItem_orderId_idx";
DROP INDEX IF EXISTS "OrderItemOption_orderItemId_idx";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261213120000_add_order_lookup_indexes';

COMMIT;
