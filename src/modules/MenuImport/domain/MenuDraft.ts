/**
 * Reglas del borrador de menú que sale de escanear fotos.
 *
 * El proveedor de IA devuelve una lectura "cruda" (RawMenuExtraction). Aquí se limpia y se
 * convierte en un borrador que el dueño revisa antes de guardar: nombres recortados, precios
 * válidos o `null`, variantes separadas, duplicados unidos y categorías ya existentes reconocidas.
 * Nada de esto toca la base de datos.
 */

import {
  suggestRecipes,
  type DraftRecipe,
  type ExistingRecipeTemplate,
} from './RecipeSuggestions.js';
import {
  buildExtraGroups,
  type DraftExtraGroup,
  type ExistingGlobalOptionGroup,
  type RawExtraGroup,
} from './ExtraGroups.js';
import {
  buildCombos,
  type ComboCandidate,
  type DraftCombo,
  type RawComboChoice,
  type RawComboContents,
  type RawComboItem,
} from './ComboSuggestions.js';

// Mismos límites que el formulario de producto/categoría del panel.
export const MENU_IMPORT_LIMITS = {
  categoryName: 100,
  productName: 80,
  productDescription: 100,
  maxCategories: 40,
  maxProducts: 300,
  maxPrice: 10_000_000,
  // Mismo largo que el nombre de un ingrediente en Inventario.
  ingredientName: 80,
  maxIngredientsPerProduct: 20,
  maxIngredients: 200,
} as const;

export type IngredientUnit = 'G' | 'ML' | 'UNIT';
const INGREDIENT_UNITS = new Set<IngredientUnit>(['G', 'ML', 'UNIT']);

export type RawMenuIngredient = { name: string | null; unit: string | null };

export type RawMenuVariant = { label: string | null; price: number | null };

export type RawMenuProduct = {
  name: string | null;
  description: string | null;
  price: number | null;
  variants?: RawMenuVariant[] | null;
  /** Ingredientes que la descripción nombra; sin preparaciones como "gratinado" o "envuelto en". */
  ingredients?: RawMenuIngredient[] | null;
  /** El producto agrupa otros productos del menú por un solo precio. */
  isCombo?: boolean | null;
  /** Lo que incluye el combo ("Papas", 1), con el nombre del producto del menú si lo hay. */
  comboItems?: RawComboItem[] | null;
  /** Lo que el cliente elige dentro del combo ("Papas": francesa o gajo). */
  comboChoices?: RawComboChoice[] | null;
};

export type RawMenuCategory = { name: string | null; products: RawMenuProduct[] | null };

export type RawMenuExtraction = {
  isMenu: boolean;
  categories: RawMenuCategory[] | null;
  /** Extras que se agregan a otros productos ("Extra queso $15"). */
  extras?: RawExtraGroup[] | null;
};

export type ExistingMenuCategory = { id: string; name: string };

export type ExistingIngredient = { id: string; name: string; unit: IngredientUnit };

export type DraftProduct = {
  name: string;
  description: string | null;
  /** `null` cuando no se pudo leer un precio válido: el dueño debe escribirlo. */
  price: number | null;
  /** Nombres de `MenuDraft.ingredients` que usa este producto. */
  ingredients: string[];
};

/** Un ingrediente detectado, una sola vez aunque lo usen varios productos. */
export type DraftIngredient = {
  name: string;
  unit: IngredientUnit;
  /** Id de un ingrediente del inventario con el mismo nombre: no se crea otro. */
  existingIngredientId: string | null;
};

export type DraftCategory = {
  name: string;
  /** Id de una categoría del menú con el mismo nombre: los productos se agregan ahí. */
  existingCategoryId: string | null;
  products: DraftProduct[];
};

export type MenuDraftWarning = 'TRUNCATED' | 'MISSING_PRICES';

export type MenuDraft = {
  categories: DraftCategory[];
  ingredients: DraftIngredient[];
  /** Recetas base sugeridas por ingredientes que se repiten (sin cantidades). */
  recipes: DraftRecipe[];
  /** Extras detectados: se guardan como grupos de opciones globales. */
  extraGroups: DraftExtraGroup[];
  /** Productos del borrador que parecen combos y qué otros productos incluyen. */
  combos: DraftCombo[];
  warnings: MenuDraftWarning[];
};

const FALLBACK_CATEGORY_NAME = 'Otros';

export function buildMenuDraft(
  raw: RawMenuExtraction,
  existingCategories: ExistingMenuCategory[] = [],
  existingIngredients: ExistingIngredient[] = [],
  existingTemplates: ExistingRecipeTemplate[] = [],
  existingExtraGroups: ExistingGlobalOptionGroup[] = [],
): MenuDraft {
  const existingByKey = new Map(
    existingCategories.map((category) => [comparisonKey(category.name), category]),
  );
  const units: SuggestedUnits = new Map();
  const comboCandidates: ComboCandidate[] = [];
  const categories: DraftCategory[] = [];
  const categoriesByKey = new Map<string, DraftCategory>();

  for (const rawCategory of raw.categories ?? []) {
    const name =
      cleanText(rawCategory.name, MENU_IMPORT_LIMITS.categoryName) ?? FALLBACK_CATEGORY_NAME;
    const key = comparisonKey(name);
    let category = categoriesByKey.get(key);
    if (!category) {
      const existing = existingByKey.get(key);
      category = {
        name: existing?.name ?? name,
        existingCategoryId: existing?.id ?? null,
        products: [],
      };
      categoriesByKey.set(key, category);
      categories.push(category);
    }
    for (const product of expandProducts(rawCategory.products ?? [], units, (name, contents) =>
      comboCandidates.push({ categoryKey: key, productName: name, ...contents }),
    )) {
      addProduct(category, product);
    }
  }

  const nonEmpty = categories.filter((category) => category.products.length > 0);
  const { categories: limited, truncated } = applyLimits(nonEmpty);
  const ingredients = collectIngredients(limited, existingIngredients, units);
  const warnings: MenuDraftWarning[] = [];
  if (truncated) warnings.push('TRUNCATED');
  if (limited.some((category) => category.products.some((product) => product.price === null)))
    warnings.push('MISSING_PRICES');
  const recipes = suggestRecipes(limited, existingTemplates);
  const extraGroups = buildExtraGroups(raw.extras, limited, existingExtraGroups);
  const combos = buildCombos(comboCandidates, limited);
  return { categories: limited, ingredients, recipes, extraGroups, combos, warnings };
}

/**
 * Junta los ingredientes de todos los productos en una sola lista (sin repetir, sin importar
 * mayúsculas ni acentos) y reconoce los que ya están en el inventario: esos conservan su nombre
 * y unidad. Los productos quedan apuntando al nombre final de cada ingrediente.
 */
function collectIngredients(
  categories: DraftCategory[],
  existingIngredients: ExistingIngredient[],
  units: SuggestedUnits,
): DraftIngredient[] {
  const existingByKey = new Map(
    existingIngredients.map((ingredient) => [comparisonKey(ingredient.name), ingredient]),
  );
  const byKey = new Map<string, DraftIngredient>();
  for (const category of categories) {
    for (const product of category.products) {
      const names: string[] = [];
      for (const name of product.ingredients) {
        const key = comparisonKey(name);
        let ingredient = byKey.get(key);
        if (!ingredient) {
          if (byKey.size >= MENU_IMPORT_LIMITS.maxIngredients) continue;
          const existing = existingByKey.get(key);
          ingredient = existing
            ? { name: existing.name, unit: existing.unit, existingIngredientId: existing.id }
            : { name, unit: units.get(name) ?? 'G', existingIngredientId: null };
          byKey.set(key, ingredient);
        }
        if (!names.includes(ingredient.name)) names.push(ingredient.name);
      }
      product.ingredients = names;
    }
  }
  return [...byKey.values()];
}

/** Unidad sugerida por la IA para cada ingrediente (por nombre limpio). */
type SuggestedUnits = Map<string, IngredientUnit>;

/** Limpia los ingredientes de un producto: nombres con mayúscula inicial, sin repetir. */
function cleanIngredients(
  raw: RawMenuIngredient[] | null | undefined,
  units: SuggestedUnits,
): string[] {
  const names: string[] = [];
  const keys = new Set<string>();
  for (const item of raw ?? []) {
    const name = cleanText(item?.name, MENU_IMPORT_LIMITS.ingredientName);
    if (!name) continue;
    const display = name.charAt(0).toLocaleUpperCase('es') + name.slice(1);
    const key = comparisonKey(display);
    if (keys.has(key)) continue;
    keys.add(key);
    names.push(display);
    const unit = item?.unit?.toUpperCase() as IngredientUnit | undefined;
    if (unit && INGREDIENT_UNITS.has(unit) && !units.has(display)) units.set(display, unit);
    if (names.length >= MENU_IMPORT_LIMITS.maxIngredientsPerProduct) break;
  }
  return names;
}

export function countDraftProducts(draft: MenuDraft): number {
  return draft.categories.reduce((total, category) => total + category.products.length, 0);
}

/**
 * Un producto con varios tamaños ("Chico $30 / Grande $45") se vuelve un producto por tamaño.
 * Cada combo (y cada tamaño de un combo) se avisa a `onCombo` con el nombre que queda.
 */
function expandProducts(
  products: RawMenuProduct[],
  units: SuggestedUnits,
  onCombo: (name: string, contents: RawComboContents) => void,
): DraftProduct[] {
  const result: DraftProduct[] = [];
  for (const product of products) {
    const name = cleanText(product.name, MENU_IMPORT_LIMITS.productName);
    if (!name) continue;
    const description = cleanText(product.description, MENU_IMPORT_LIMITS.productDescription);
    const combo: RawComboContents | null = product.isCombo
      ? { items: product.comboItems ?? [], choices: product.comboChoices ?? [] }
      : null;
    const isCombo = combo !== null && (combo.items.length > 0 || combo.choices.length > 0);
    // Un combo se arma con productos, no con ingredientes propios.
    const ingredients = isCombo ? [] : cleanIngredients(product.ingredients, units);
    const variants = (product.variants ?? []).filter(
      (variant) => cleanText(variant.label, 40) !== null || normalizePrice(variant.price) !== null,
    );

    if (variants.length >= 2) {
      for (const variant of variants) {
        const label = cleanText(variant.label, 40);
        const variantName = label
          ? truncate(`${name} (${label})`, MENU_IMPORT_LIMITS.productName)
          : name;
        if (isCombo) onCombo(variantName, combo!);
        result.push({
          name: variantName,
          description,
          price: normalizePrice(variant.price) ?? normalizePrice(product.price),
          ingredients: [...ingredients],
        });
      }
      continue;
    }

    if (isCombo) onCombo(name, combo!);
    result.push({
      name,
      description,
      price: normalizePrice(product.price) ?? normalizePrice(variants[0]?.price ?? null),
      ingredients,
    });
  }
  return result;
}

function addProduct(category: DraftCategory, product: DraftProduct): void {
  const key = comparisonKey(product.name);
  const duplicate = category.products.find((item) => comparisonKey(item.name) === key);
  if (!duplicate) {
    category.products.push(product);
    return;
  }
  // La misma línea leída dos veces (p. ej. en dos fotos que se traslapan): se completa la primera.
  if (duplicate.price === null) duplicate.price = product.price;
  if (!duplicate.description) duplicate.description = product.description;
  if (duplicate.ingredients.length === 0) duplicate.ingredients = product.ingredients;
}

function applyLimits(categories: DraftCategory[]): {
  categories: DraftCategory[];
  truncated: boolean;
} {
  let remaining: number = MENU_IMPORT_LIMITS.maxProducts;
  let truncated = categories.length > MENU_IMPORT_LIMITS.maxCategories;
  const limited: DraftCategory[] = [];
  for (const category of categories.slice(0, MENU_IMPORT_LIMITS.maxCategories)) {
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    if (category.products.length > remaining) truncated = true;
    const products = category.products.slice(0, remaining);
    remaining -= products.length;
    limited.push({ ...category, products });
  }
  return { categories: limited, truncated };
}

export function normalizePrice(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  if (rounded <= 0 || rounded > MENU_IMPORT_LIMITS.maxPrice) return null;
  return rounded;
}

/** Recorta espacios, quita texto vacío y convierte LETRAS MAYÚSCULAS en "Letras mayúsculas". */
export function cleanText(value: string | null | undefined, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  return truncate(fromShouting(collapsed), maxLength);
}

function fromShouting(value: string): string {
  const letters = value.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4 || letters !== letters.toLocaleUpperCase('es')) return value;
  const lower = value.toLocaleLowerCase('es');
  return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const cut = value.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** Clave para comparar nombres sin importar mayúsculas, acentos ni espacios. */
export function comparisonKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase('es')
    .replace(/\s+/g, ' ')
    .trim();
}
