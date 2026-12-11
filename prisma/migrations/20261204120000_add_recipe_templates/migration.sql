-- Recetas globales: ingredientes compartidos que varios productos usan ligados.

-- AlterTable
ALTER TABLE "RecipeItem" ADD COLUMN "recipeTemplateId" TEXT;

-- Cada renglón de receta sigue teniendo un solo dueño; ahora también puede ser una receta global.
ALTER TABLE "RecipeItem" DROP CONSTRAINT "RecipeItem_single_owner_check";
ALTER TABLE "RecipeItem" ADD CONSTRAINT "RecipeItem_single_owner_check"
  CHECK (num_nonnulls("productId", "productOptionId", "globalOptionId", "recipeTemplateId") = 1);

-- CreateTable
CREATE TABLE "RecipeTemplate" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecipeTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRecipeTemplate" (
    "productId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductRecipeTemplate_pkey" PRIMARY KEY ("productId","templateId")
);

-- CreateIndex
CREATE INDEX "RecipeTemplate_businessId_idx" ON "RecipeTemplate"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeTemplate_businessId_name_key" ON "RecipeTemplate"("businessId", "name");

-- CreateIndex
CREATE INDEX "ProductRecipeTemplate_templateId_idx" ON "ProductRecipeTemplate"("templateId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeItem_recipeTemplateId_ingredientId_key" ON "RecipeItem"("recipeTemplateId", "ingredientId");

-- AddForeignKey
ALTER TABLE "RecipeItem" ADD CONSTRAINT "RecipeItem_recipeTemplateId_fkey" FOREIGN KEY ("recipeTemplateId") REFERENCES "RecipeTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeTemplate" ADD CONSTRAINT "RecipeTemplate_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecipeTemplate" ADD CONSTRAINT "ProductRecipeTemplate_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecipeTemplate" ADD CONSTRAINT "ProductRecipeTemplate_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "RecipeTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
