-- Reversión de 20261204120000_add_recipe_templates.
-- Prisma no ejecuta este archivo automáticamente. Para revertir (un solo paso):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20261204120000_add_recipe_templates/down.sql
-- Al final también borra el registro en _prisma_migrations, así `prisma migrate deploy`
-- puede volver a aplicarla.
--
-- Pérdida de datos: las recetas globales, sus ingredientes y a qué productos estaban ligadas.
-- Las recetas propias de productos y opciones, el stock y los movimientos no cambian. Los
-- productos que solo tenían receta global dejan de descontar esos ingredientes.

BEGIN;

DELETE FROM "RecipeItem" WHERE "recipeTemplateId" IS NOT NULL;
ALTER TABLE "RecipeItem" DROP CONSTRAINT IF EXISTS "RecipeItem_single_owner_check";
ALTER TABLE "RecipeItem" ADD CONSTRAINT "RecipeItem_single_owner_check"
  CHECK (num_nonnulls("productId", "productOptionId", "globalOptionId") = 1);
ALTER TABLE "RecipeItem" DROP CONSTRAINT IF EXISTS "RecipeItem_recipeTemplateId_fkey";
DROP INDEX IF EXISTS "RecipeItem_recipeTemplateId_ingredientId_key";
ALTER TABLE "RecipeItem" DROP COLUMN IF EXISTS "recipeTemplateId";

DROP TABLE IF EXISTS "ProductRecipeTemplate";
DROP TABLE IF EXISTS "RecipeTemplate";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204120000_add_recipe_templates';

COMMIT;
