-- Reversión de 20261204090000_add_order_item_notes.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261204090000_add_order_item_notes/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: los comentarios de cocina de cada renglón. Los pedidos, sus productos,
-- extras e ingredientes quitados no cambian.

BEGIN;

ALTER TABLE "OrderItem" DROP COLUMN IF EXISTS "notes";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204090000_add_order_item_notes';

COMMIT;
