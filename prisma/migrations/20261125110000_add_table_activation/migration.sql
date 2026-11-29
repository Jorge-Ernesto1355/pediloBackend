-- Anti-abuso de mesas: cuentas abiertas desde el QR por verificar y ajuste opcional
-- "El mesero debe activar la mesa".

-- Ajuste por restaurante (apagado por defecto: el comensal puede abrir la cuenta con su pedido).
ALTER TABLE "BusinessSettings" ADD COLUMN "tableActivationRequired" BOOLEAN NOT NULL DEFAULT false;

-- Cuenta abierta por un pedido del QR (no por el mesero) y cuándo la verificó el personal.
-- Las cuentas existentes quedan como abiertas por el personal (no muestran "verificar").
ALTER TABLE "table_sessions"
  ADD COLUMN "openedByDiner" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "verifiedByUserId" TEXT;
