-- Mesas del restaurante (servicio en mesa con QR): número, capacidad y token del QR.
-- Reversión: down.sql en esta misma carpeta (ver instrucciones ahí).
-- Nota: se omiten a propósito los cambios ajenos que `prisma migrate diff` propone contra la
-- base local (tablas de inventario de otra rama, columnas de OrderItemOption y el índice
-- discounts_businessId_status_idx); no forman parte de este cambio.

-- CreateTable
CREATE TABLE "dining_tables" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "qrToken" VARCHAR(64) NOT NULL,
    "qrRotatedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dining_tables_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "dining_tables_number_check" CHECK ("number" BETWEEN 1 AND 999),
    CONSTRAINT "dining_tables_capacity_check" CHECK ("capacity" BETWEEN 1 AND 20)
);

-- CreateIndex
CREATE UNIQUE INDEX "dining_tables_qrToken_key" ON "dining_tables"("qrToken");

-- CreateIndex
CREATE INDEX "dining_tables_businessId_archivedAt_idx" ON "dining_tables"("businessId", "archivedAt");

-- Un número por mesa activa; al eliminar (archivar) una mesa su número queda libre.
CREATE UNIQUE INDEX "dining_tables_business_number_active_key"
    ON "dining_tables"("businessId", "number")
    WHERE "archivedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
