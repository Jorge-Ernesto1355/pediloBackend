-- Índices para leer pedidos por cliente y los renglones de cada pedido.
-- Medición (docs/audit/endpoints.md, base local con 4,192 pedidos):
--   lista de clientes 521 ms → 3.4 ms; pedidos de la comanda 10.9 ms → 1.3 ms;
--   historial 6.9 ms → 0.4 ms. Sin estos índices cada consulta recorre las tablas completas
--   (de todos los negocios), así que el costo crece con el historial.
--
-- Solo agrega índices: no cambia datos ni columnas. CREATE INDEX bloquea las escrituras de la
-- tabla mientras se construye (en tablas de este tamaño, típicamente menos de un segundo). Si se
-- prefiere no bloquear, crear los índices a mano con CREATE INDEX CONCURRENTLY (uno por uno,
-- fuera de una transacción) y luego marcar esta migración como aplicada:
--   npx prisma migrate resolve --applied 20261213120000_add_order_lookup_indexes
-- Reversión: down.sql en esta misma carpeta.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_customerId_idx" ON "Order"("customerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OrderItemOption_orderItemId_idx" ON "OrderItemOption"("orderItemId");
