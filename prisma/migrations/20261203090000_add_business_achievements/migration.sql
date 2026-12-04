-- Logros del negocio: una fila por logro ganado. Solo agrega una tabla; no toca datos existentes.
-- Los logros con historial se calculan y guardan la primera vez que el negocio abre su libreta.
-- CreateTable
CREATE TABLE "business_achievements" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "retroactive" BOOLEAN NOT NULL DEFAULT false,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_achievements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_achievements_businessId_key_key" ON "business_achievements"("businessId", "key");

-- AddForeignKey
ALTER TABLE "business_achievements" ADD CONSTRAINT "business_achievements_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
