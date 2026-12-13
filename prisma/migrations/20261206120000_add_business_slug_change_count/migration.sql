-- Límite de cambios de URL por negocio: cada URL anterior queda apartada para el negocio (sus QR
-- impresos), así que se cuentan los cambios. Los negocios existentes empiezan en 0.
-- AlterTable
ALTER TABLE "Business" ADD COLUMN "slugChangeCount" INTEGER NOT NULL DEFAULT 0;
