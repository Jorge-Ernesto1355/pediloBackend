-- Servicio en mesa, fase 2: cuentas de mesa, comensales anónimos y aprobación de pedidos por QR.
-- Reversión: down.sql en esta misma carpeta (ver instrucciones ahí).
-- Nota: se omiten a propósito los cambios ajenos que `prisma migrate diff` propone contra la
-- base local (tablas de inventario de otra rama, columnas de OrderItemOption y el índice
-- discounts_businessId_status_idx); no forman parte de este cambio.

-- AlterEnum (PostgreSQL 12+: ADD VALUE puede ir en la misma migración mientras no se use aquí).
ALTER TYPE "OrderStatus" ADD VALUE 'PENDING_APPROVAL';
ALTER TYPE "OrderStatus" ADD VALUE 'REJECTED';

-- CreateEnum
CREATE TYPE "TableSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedByUserId" TEXT,
ADD COLUMN     "dinerSessionId" TEXT,
ADD COLUMN     "rejectedAt" TIMESTAMP(3),
ADD COLUMN     "rejectedByUserId" TEXT,
ADD COLUMN     "rejectedReason" VARCHAR(200),
ADD COLUMN     "tableId" TEXT,
ADD COLUMN     "tableSessionId" TEXT;

-- CreateTable
CREATE TABLE "table_sessions" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "status" "TableSessionStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "table_sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "table_sessions_closed_check" CHECK (("status" = 'OPEN') = ("closedAt" IS NULL))
);

-- CreateTable
CREATE TABLE "diner_sessions" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "tableSessionId" TEXT,
    "tokenHash" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "diner_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "table_sessions_businessId_status_idx" ON "table_sessions"("businessId", "status");
CREATE INDEX "table_sessions_tableId_openedAt_idx" ON "table_sessions"("tableId", "openedAt");
-- Una mesa nunca tiene dos cuentas abiertas.
CREATE UNIQUE INDEX "table_sessions_one_open_per_table_key"
    ON "table_sessions"("tableId")
    WHERE "status" = 'OPEN';

CREATE UNIQUE INDEX "diner_sessions_tokenHash_key" ON "diner_sessions"("tokenHash");
CREATE INDEX "diner_sessions_tableSessionId_idx" ON "diner_sessions"("tableSessionId");
CREATE INDEX "diner_sessions_tableId_createdAt_idx" ON "diner_sessions"("tableId", "createdAt");

CREATE INDEX "Order_tableSessionId_status_idx" ON "Order"("tableSessionId", "status");
CREATE INDEX "Order_dinerSessionId_status_idx" ON "Order"("dinerSessionId", "status");
CREATE INDEX "Order_tableId_idx" ON "Order"("tableId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "dining_tables"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_tableSessionId_fkey" FOREIGN KEY ("tableSessionId") REFERENCES "table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_dinerSessionId_fkey" FOREIGN KEY ("dinerSessionId") REFERENCES "diner_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "diner_sessions" ADD CONSTRAINT "diner_sessions_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "diner_sessions" ADD CONSTRAINT "diner_sessions_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "diner_sessions" ADD CONSTRAINT "diner_sessions_tableSessionId_fkey" FOREIGN KEY ("tableSessionId") REFERENCES "table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
