-- Reversión de 20261129100000_add_order_hand_over.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261129100000_add_order_hand_over/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: cuándo y quién entregó cada pedido desde el tablero de cocina. Los pedidos
-- siguen READY; sin estas columnas el tablero de cocina no puede ocultar los ya entregados.

BEGIN;

ALTER TABLE "Order"
  DROP COLUMN IF EXISTS "handedOverAt",
  DROP COLUMN IF EXISTS "handedOverByUserId";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261129100000_add_order_hand_over';

COMMIT;
