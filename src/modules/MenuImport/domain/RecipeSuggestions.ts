/**
 * Recetas base sugeridas a partir de los ingredientes leídos del menú. Sin IA: solo se cuenta qué
 * ingredientes se repiten. Nunca trae cantidades (el menú no las dice): el dueño las escribe en la
 * revisión y, si no lo hace, la receta no se guarda.
 *
 * Dos patrones:
 * - Por categoría: el grupo más grande de ingredientes que comparten al menos 3 productos y al
 *   menos la mitad de la categoría ("Base de Tacos": cebolla y cilantro en 4 de 5 tacos).
 * - En todo el menú: un ingrediente que usan al menos 5 productos de 2 o más categorías y que no
 *   quedó en una receta por categoría (por ejemplo "Tortilla de harina").
 */

import { comparisonKey } from './MenuDraft.js';

export const RECIPE_SUGGESTION_RULES = {
  minProducts: 3,
  /** Parte de la categoría que debe compartir los ingredientes. */
  minCategoryShare: 0.5,
  menuWideMinProducts: 5,
  menuWideMinCategories: 2,
  maxSuggestions: 10,
  nameMaxLength: 60,
} as const;

export type ProductRef = { categoryIndex: number; productIndex: number };

export type DraftRecipe = {
  name: string;
  /** Receta base del negocio con exactamente esos ingredientes: se reutiliza, no se crea otra. */
  existingTemplateId: string | null;
  /** Nombres de `MenuDraft.ingredients`. */
  ingredients: string[];
  /** Productos del borrador que la usarían. */
  products: ProductRef[];
};

export type ExistingRecipeTemplate = { id: string; name: string; ingredientNames: string[] };

type SuggestionCategory = { name: string; products: Array<{ ingredients: string[] }> };

export function suggestRecipes(
  categories: SuggestionCategory[],
  existingTemplates: ExistingRecipeTemplate[] = [],
): DraftRecipe[] {
  const suggestions: DraftRecipe[] = [];
  const inCategoryRecipes = new Set<string>();

  categories.forEach((category, categoryIndex) => {
    const group = sharedIngredients(category.products);
    if (!group) return;
    group.ingredients.forEach((name) => inCategoryRecipes.add(name));
    suggestions.push({
      name: limitName(`Base de ${category.name}`),
      existingTemplateId: null,
      ingredients: group.ingredients,
      products: group.products.map((productIndex) => ({ categoryIndex, productIndex })),
    });
  });

  for (const suggestion of menuWideIngredients(categories, inCategoryRecipes))
    suggestions.push(suggestion);

  return suggestions
    .slice(0, RECIPE_SUGGESTION_RULES.maxSuggestions)
    .map((suggestion) => withExistingTemplate(suggestion, existingTemplates));
}

/**
 * El grupo más grande de ingredientes que comparten suficientes productos de la categoría. Se
 * arma de forma voraz: del más común al menos común, mientras sigan alcanzando los productos.
 */
function sharedIngredients(
  products: Array<{ ingredients: string[] }>,
): { ingredients: string[]; products: number[] } | null {
  const needed = Math.max(
    RECIPE_SUGGESTION_RULES.minProducts,
    Math.ceil(products.length * RECIPE_SUGGESTION_RULES.minCategoryShare),
  );
  if (products.length < needed) return null;

  const counts = new Map<string, number>();
  for (const product of products)
    for (const name of new Set(product.ingredients)) counts.set(name, (counts.get(name) ?? 0) + 1);
  // Más usados primero; empate por orden de aparición (Map conserva el orden).
  const candidates = [...counts.entries()]
    .filter(([, count]) => count >= needed)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  if (candidates.length === 0) return null;

  let chosen: string[] = [];
  let users = products.map((_, index) => index);
  for (const name of candidates) {
    const next = users.filter((index) => products[index]!.ingredients.includes(name));
    if (next.length < needed) continue;
    chosen = [...chosen, name];
    users = next;
  }
  return chosen.length > 0 ? { ingredients: chosen, products: users } : null;
}

function menuWideIngredients(categories: SuggestionCategory[], skip: Set<string>): DraftRecipe[] {
  const uses = new Map<string, ProductRef[]>();
  categories.forEach((category, categoryIndex) =>
    category.products.forEach((product, productIndex) => {
      for (const name of new Set(product.ingredients)) {
        if (skip.has(name)) continue;
        const refs = uses.get(name) ?? [];
        refs.push({ categoryIndex, productIndex });
        uses.set(name, refs);
      }
    }),
  );
  return [...uses.entries()]
    .filter(
      ([, refs]) =>
        refs.length >= RECIPE_SUGGESTION_RULES.menuWideMinProducts &&
        new Set(refs.map((ref) => ref.categoryIndex)).size >=
          RECIPE_SUGGESTION_RULES.menuWideMinCategories,
    )
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, refs]) => ({
      name: limitName(name),
      existingTemplateId: null,
      ingredients: [name],
      products: refs,
    }));
}

/** Si el negocio ya tiene una receta base con los mismos ingredientes, se usa esa. */
function withExistingTemplate(
  suggestion: DraftRecipe,
  templates: ExistingRecipeTemplate[],
): DraftRecipe {
  const key = ingredientSetKey(suggestion.ingredients);
  const match = templates.find((template) => ingredientSetKey(template.ingredientNames) === key);
  return match ? { ...suggestion, name: match.name, existingTemplateId: match.id } : suggestion;
}

function ingredientSetKey(names: string[]): string {
  return [...new Set(names.map(comparisonKey))].sort().join('|');
}

function limitName(name: string): string {
  const max = RECIPE_SUGGESTION_RULES.nameMaxLength;
  return name.length <= max ? name : `${name.slice(0, max - 1).trimEnd()}…`;
}
