-- Tablero de cocina: "Entregar pedido". El pedido sigue READY (ventas, lealtad, cuentas de mesa
-- e inventario no cambian); estas columnas solo lo sacan de la vista operativa activa.
ALTER TABLE "Order" ADD COLUMN     "handedOverAt" TIMESTAMP(3),
ADD COLUMN     "handedOverByUserId" TEXT;

-- Los pedidos que ya estaban listos (no a domicilio) se dieron por entregados: el tablero
-- arranca solo con los pedidos que de verdad están en curso. Los de domicilio salen del tablero
-- con el flujo del repartidor y no usan esta marca.
UPDATE "Order"
SET "handedOverAt" = "updatedAt"
WHERE "status" = 'READY' AND "fulfillmentType" <> 'DELIVERY';
