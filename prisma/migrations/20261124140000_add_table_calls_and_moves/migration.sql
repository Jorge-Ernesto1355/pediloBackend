-- Servicio en mesa, fase 4: llamar al mesero / pedir la cuenta y cambio de mesa (registro y
-- solicitudes que aprueba el mesero).
-- Reversión: down.sql en esta misma carpeta (ver instrucciones ahí).
-- Nota: se omiten a propósito los cambios ajenos que `prisma migrate diff` propone contra la
-- base local (tablas de inventario de otra rama, columnas de OrderItemOption y el índice
-- discounts_businessId_status_idx); no forman parte de este cambio.

-- CreateEnum
CREATE TYPE "TableCallType" AS ENUM ('WAITER', 'BILL');

-- CreateEnum
CREATE TYPE "TableCallStatus" AS ENUM ('PENDING', 'ATTENDED');

-- CreateEnum
CREATE TYPE "TableMoveKind" AS ENUM ('DINER', 'STAFF_FULL', 'STAFF_PARTIAL', 'STAFF_MERGE');

-- CreateEnum
CREATE TYPE "TableMoveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "table_calls" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "tableSessionId" TEXT,
    "dinerSessionId" TEXT,
    "type" "TableCallType" NOT NULL,
    "status" "TableCallStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attendedAt" TIMESTAMP(3),
    "attendedByUserId" TEXT,

    CONSTRAINT "table_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "table_moves" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "fromTableId" TEXT NOT NULL,
    "toTableId" TEXT NOT NULL,
    "fromSessionId" TEXT,
    "toSessionId" TEXT,
    "kind" "TableMoveKind" NOT NULL,
    "dinerSessionId" TEXT,
    "movedByUserId" TEXT,
    "moveRequestId" TEXT,
    "orderIds" JSONB NOT NULL,
    "reason" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "table_move_requests" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "fromTableId" TEXT NOT NULL,
    "toTableId" TEXT NOT NULL,
    "dinerSessionId" TEXT NOT NULL,
    "partySize" INTEGER NOT NULL,
    "status" "TableMoveRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,

    CONSTRAINT "table_move_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "table_calls_businessId_status_createdAt_idx" ON "table_calls"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "table_calls_tableId_type_createdAt_idx" ON "table_calls"("tableId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "table_moves_businessId_createdAt_idx" ON "table_moves"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "table_moves_fromTableId_createdAt_idx" ON "table_moves"("fromTableId", "createdAt");

-- CreateIndex
CREATE INDEX "table_moves_toTableId_createdAt_idx" ON "table_moves"("toTableId", "createdAt");

-- CreateIndex
CREATE INDEX "table_moves_dinerSessionId_idx" ON "table_moves"("dinerSessionId");

-- CreateIndex
CREATE INDEX "table_move_requests_businessId_status_createdAt_idx" ON "table_move_requests"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "table_move_requests_fromTableId_status_idx" ON "table_move_requests"("fromTableId", "status");

-- CreateIndex
CREATE INDEX "table_move_requests_toTableId_status_idx" ON "table_move_requests"("toTableId", "status");

-- AddForeignKey
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_moves" ADD CONSTRAINT "table_moves_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_moves" ADD CONSTRAINT "table_moves_fromTableId_fkey" FOREIGN KEY ("fromTableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_moves" ADD CONSTRAINT "table_moves_toTableId_fkey" FOREIGN KEY ("toTableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_requests" ADD CONSTRAINT "table_move_requests_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_requests" ADD CONSTRAINT "table_move_requests_fromTableId_fkey" FOREIGN KEY ("fromTableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_requests" ADD CONSTRAINT "table_move_requests_toTableId_fkey" FOREIGN KEY ("toTableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_requests" ADD CONSTRAINT "table_move_requests_dinerSessionId_fkey" FOREIGN KEY ("dinerSessionId") REFERENCES "diner_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Marca cuándo un comensal pasó a otra mesa (para decirle a cuál si vuelve al QR anterior).
ALTER TABLE "diner_sessions" ADD COLUMN "movedAt" TIMESTAMP(3);

-- Una llamada pendiente por mesa y tipo: llamar dos veces no duplica el aviso.
CREATE UNIQUE INDEX "table_calls_one_pending_key"
    ON "table_calls"("tableId", "type")
    WHERE "status" = 'PENDING';

-- Una solicitud de cambio de mesa pendiente por comensal.
CREATE UNIQUE INDEX "table_move_requests_one_pending_key"
    ON "table_move_requests"("dinerSessionId")
    WHERE "status" = 'PENDING';

ALTER TABLE "table_move_requests"
    ADD CONSTRAINT "table_move_requests_party_size_check" CHECK ("partySize" BETWEEN 1 AND 20);
