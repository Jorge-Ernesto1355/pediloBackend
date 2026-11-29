-- Reversión de 20261124140000_add_table_calls_and_moves.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261124140000_add_table_calls_and_moves/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- ADVERTENCIA (pérdida de datos): borra las llamadas al mesero, el historial de cambios de mesa
-- y las solicitudes de cambio. Los pedidos y cuentas no cambian.

BEGIN;

ALTER TABLE "diner_sessions" DROP COLUMN IF EXISTS "movedAt";

DROP TABLE "table_move_requests";
DROP TABLE "table_moves";
DROP TABLE "table_calls";

DROP TYPE "TableMoveRequestStatus";
DROP TYPE "TableMoveKind";
DROP TYPE "TableCallStatus";
DROP TYPE "TableCallType";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261124140000_add_table_calls_and_moves';

COMMIT;
