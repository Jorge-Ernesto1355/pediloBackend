-- Reversión de 20261129090000_add_order_item_removed_ingredients.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261129090000_add_order_item_removed_ingredients/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: qué ingredientes se quitaron en cada renglón ("Sin cebolla"). Los pedidos,
-- sus productos y sus extras no cambian.

BEGIN;

DROP TABLE IF EXISTS "OrderItemRemovedIngredient";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261129090000_add_order_item_removed_ingredients';

COMMIT;
