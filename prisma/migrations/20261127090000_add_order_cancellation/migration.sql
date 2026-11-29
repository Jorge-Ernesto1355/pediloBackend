-- Cancelación de pedidos por el personal (p. ej. el mesero quita un pedido de la cuenta de una
-- mesa): queda registrado quién lo canceló, cuándo y, si lo dio, el motivo.
-- Los pedidos cancelados antes de esta migración quedan con estos campos en NULL.
ALTER TABLE "Order"
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancelledByUserId" TEXT,
  ADD COLUMN "cancelledReason" VARCHAR(200);
