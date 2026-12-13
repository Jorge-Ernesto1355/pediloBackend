-- Comentario de cocina por renglón del pedido ("semi dorado", "más crudo"). Opcional, máximo
-- 50 caracteres; la comanda lo muestra como etiqueta del producto.
ALTER TABLE "OrderItem" ADD COLUMN "notes" VARCHAR(50);
