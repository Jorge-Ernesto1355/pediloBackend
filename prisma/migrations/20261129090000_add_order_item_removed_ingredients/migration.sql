-- Personalización de productos: ingredientes de la receta que el cliente pidió quitar en un
-- renglón del pedido ("Sin cebolla"). Copia del nombre sin FK al ingrediente: el historial no
-- cambia si después se archiva el ingrediente o se edita la receta.
CREATE TABLE "OrderItemRemovedIngredient" (
    "id" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "OrderItemRemovedIngredient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OrderItemRemovedIngredient_orderItemId_ingredientId_key" ON "OrderItemRemovedIngredient"("orderItemId", "ingredientId");

ALTER TABLE "OrderItemRemovedIngredient" ADD CONSTRAINT "OrderItemRemovedIngredient_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
