-- Reversión de 20261203090000_add_business_achievements.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261203090000_add_business_achievements/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: qué logros ganó cada negocio, cuándo y si ya los vio. Las fechas se pueden
-- volver a calcular desde los pedidos; el estado "visto" no.

BEGIN;

DROP TABLE IF EXISTS "business_achievements";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203090000_add_business_achievements';

COMMIT;
