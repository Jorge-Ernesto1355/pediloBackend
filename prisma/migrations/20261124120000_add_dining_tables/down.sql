-- Reversión de 20261124120000_add_dining_tables.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261124120000_add_dining_tables/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- ADVERTENCIA (pérdida de datos): borra todas las mesas y sus QR. Los QR impresos dejan de
-- funcionar.

BEGIN;

DROP TABLE "dining_tables";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261124120000_add_dining_tables';

COMMIT;
