-- Horario para aceptar pedidos por QR: turnos por día, cierre manual con vencimiento y minutos
-- antes del cierre para la última orden. Reutiliza BusinessSchedule (días, horas e isClosed).
-- Reversión: down.sql en esta misma carpeta (ver instrucciones ahí).

-- AlterTable
ALTER TABLE "BusinessSchedule" ADD COLUMN "shifts" JSONB,
ADD COLUMN "closedUntil" TIMESTAMP(3),
ADD COLUMN "lastOrderMinutes" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "BusinessSchedule"
    ADD CONSTRAINT "BusinessSchedule_last_order_minutes_check"
    CHECK ("lastOrderMinutes" BETWEEN 0 AND 240);
