-- URLs anteriores que se liberan sin visitas: se guarda la última vez que alguien las abrió. Las
-- existentes empiezan a contar desde hoy (nadie pierde una URL al aplicar la migración).
-- AlterTable
ALTER TABLE "BusinessSlugHistory" ADD COLUMN "lastVisitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
