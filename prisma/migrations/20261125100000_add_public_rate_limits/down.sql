-- Reversión de 20261125100000_add_public_rate_limits.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261125100000_add_public_rate_limits/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: contadores (sin importancia) y el registro de bloqueos.

BEGIN;

DROP TABLE IF EXISTS "rate_limit_blocks";
DROP TABLE IF EXISTS "rate_limit_buckets";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261125100000_add_public_rate_limits';

COMMIT;
