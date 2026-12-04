-- Reversión de 20261125090000_add_ordering_hours.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261125090000_add_ordering_hours/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- ADVERTENCIA (pérdida de datos): borra los turnos por día y los minutos antes del cierre;
-- queda el horario simple (días + hora de apertura y cierre). Un cierre manual activo se
-- mantiene sin vencimiento (isClosed no se toca).

BEGIN;

ALTER TABLE "BusinessSchedule" DROP CONSTRAINT IF EXISTS "BusinessSchedule_last_order_minutes_check";
ALTER TABLE "BusinessSchedule"
  DROP COLUMN IF EXISTS "shifts",
  DROP COLUMN IF EXISTS "closedUntil",
  DROP COLUMN IF EXISTS "lastOrderMinutes";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261125090000_add_ordering_hours';

COMMIT;
