-- Guía de configuración inicial: guarda los pasos opcionales (revisar el menú público y
-- compartir el enlace). Los negocios que ya existían ya pasaron por ahí: se marcan como hechos,
-- así solo ven la guía si de verdad les falta WhatsApp o productos.
-- AlterTable
ALTER TABLE "Business" ADD COLUMN "setupProgress" JSONB NOT NULL DEFAULT '{}';

UPDATE "Business" SET "setupProgress" = '{"review":"done","share":"done"}';
