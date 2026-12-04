-- Limitador persistente de los endpoints públicos de mesa (QR).

-- Contadores de ventana fija. "windowEndsAt" en milisegundos (BIGINT): no depende de la zona
-- horaria de la sesión de la base.
CREATE TABLE "rate_limit_buckets" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "windowEndsAt" BIGINT NOT NULL,

    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "rate_limit_buckets_count_check" CHECK ("count" >= 0)
);

-- Limpieza periódica de contadores vencidos.
CREATE INDEX "rate_limit_buckets_windowEndsAt_idx" ON "rate_limit_buckets"("windowEndsAt");

-- Bloqueos vigentes y registro de bloqueos (la IP solo como huella HMAC).
CREATE TABLE "rate_limit_blocks" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "blockedUntil" TIMESTAMP(3) NOT NULL,
    "ipHash" TEXT,
    "businessId" TEXT,
    "tableId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_limit_blocks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rate_limit_blocks_level_check" CHECK ("level" BETWEEN 1 AND 3)
);

-- Bloqueo vigente por llave, escalamiento (bloqueos de la llave en 24 h) y revisión por negocio.
CREATE INDEX "rate_limit_blocks_key_blockedUntil_idx" ON "rate_limit_blocks"("key", "blockedUntil");
CREATE INDEX "rate_limit_blocks_key_createdAt_idx" ON "rate_limit_blocks"("key", "createdAt");
CREATE INDEX "rate_limit_blocks_businessId_createdAt_idx" ON "rate_limit_blocks"("businessId", "createdAt");
CREATE INDEX "rate_limit_blocks_createdAt_idx" ON "rate_limit_blocks"("createdAt");
