-- Pedidos del menú público: llave para que el cliente siga su solicitud (aceptada o rechazada).
-- Solo agrega una columna opcional; los pedidos existentes quedan sin llave.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN "trackingToken" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "Order_trackingToken_key" ON "Order"("trackingToken");
