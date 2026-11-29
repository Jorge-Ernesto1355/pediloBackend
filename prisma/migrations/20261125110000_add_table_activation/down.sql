-- Reversión de 20261125110000_add_table_activation.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261125110000_add_table_activation/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: el ajuste "El mesero debe activar la mesa" y la marca de verificación.

BEGIN;

ALTER TABLE "table_sessions"
  DROP COLUMN IF EXISTS "openedByDiner",
  DROP COLUMN IF EXISTS "verifiedAt",
  DROP COLUMN IF EXISTS "verifiedByUserId";
ALTER TABLE "BusinessSettings" DROP COLUMN IF EXISTS "tableActivationRequired";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261125110000_add_table_activation';

COMMIT;
