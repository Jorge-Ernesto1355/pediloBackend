-- CreateEnum
CREATE TYPE "OrderFeedbackIssue" AS ENUM ('SLOW', 'COLD', 'MISSING_ITEM', 'WRONG_ITEM', 'TASTE', 'PORTION', 'PACKAGING', 'SERVICE');

-- CreateTable
CREATE TABLE "OrderFeedback" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "issues" "OrderFeedbackIssue"[],
    "comment" VARCHAR(280),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByUserId" TEXT,

    CONSTRAINT "OrderFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderFeedback_orderId_key" ON "OrderFeedback"("orderId");

-- CreateIndex
CREATE INDEX "OrderFeedback_businessId_createdAt_idx" ON "OrderFeedback"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "OrderFeedback_businessId_resolvedAt_rating_idx" ON "OrderFeedback"("businessId", "resolvedAt", "rating");

-- AddForeignKey
ALTER TABLE "OrderFeedback" ADD CONSTRAINT "OrderFeedback_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderFeedback" ADD CONSTRAINT "OrderFeedback_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

