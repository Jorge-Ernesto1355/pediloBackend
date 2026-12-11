export type ProductRecipeIngredient = { ingredientId: string; name: string };
export type RemovedIngredient = { ingredientId: string; name: string };

type RecipeIngredientRow = { ingredientId: string; ingredient: { name: string } };

/**
 * Lo que se puede quitar de un producto ("Sin cebolla"): su receta propia y la de sus recetas
 * globales, sin la de sus extras. Un ingrediente repetido aparece una vez. Es la misma lista que
 * ve el cliente en el menú público y la que valida el pedido.
 */
export function removableIngredientsOf(product: {
  recipeItems?: RecipeIngredientRow[];
  recipeTemplates?: { template: { recipeItems: RecipeIngredientRow[] } }[];
}): ProductRecipeIngredient[] {
  const rows = [
    ...(product.recipeItems ?? []),
    ...(product.recipeTemplates ?? []).flatMap((link) => link.template.recipeItems),
  ];
  const seen = new Set<string>();
  return rows.flatMap((line) => {
    if (seen.has(line.ingredientId)) return [];
    seen.add(line.ingredientId);
    return [{ ingredientId: line.ingredientId, name: line.ingredient.name }];
  });
}

/**
 * "Sin cebolla": ingredientes de la receta del producto que el cliente pidió quitar en un
 * renglón. Solo se aceptan ingredientes de la receta del propio producto (no de sus extras).
 * La receta y el inventario no cambian: el renglón guarda una copia del nombre.
 * Devuelve null si algún id no pertenece a la receta.
 */
export function resolveRemovedIngredients(
  recipe: ProductRecipeIngredient[],
  requestedIds: string[] | undefined,
): RemovedIngredient[] | null {
  if (!requestedIds || requestedIds.length === 0) return [];
  const byId = new Map(recipe.map((line) => [line.ingredientId, line]));
  const resolved: RemovedIngredient[] = [];
  for (const id of new Set(requestedIds)) {
    const line = byId.get(id);
    if (!line) return null;
    resolved.push({ ingredientId: line.ingredientId, name: line.name });
  }
  return resolved.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
