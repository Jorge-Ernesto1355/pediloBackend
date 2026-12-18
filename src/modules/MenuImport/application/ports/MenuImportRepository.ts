import type {
  ExistingIngredient,
  ExistingMenuCategory,
  IngredientUnit,
} from '../../domain/MenuDraft.js';
import type { ExistingRecipeTemplate, ProductRef } from '../../domain/RecipeSuggestions.js';
import type { ExistingGlobalOptionGroup } from '../../domain/ExtraGroups.js';

export type MenuImportScope = { ownerUserId: string; businessId: string; menuId: string };

export type ImportProductInput = {
  name: string;
  description: string | null;
  price: number;
  /** Receta propia del producto (ingredientes que no vienen de una receta base), por nombre. */
  ingredients?: Array<{ ingredient: string; quantity: number }>;
};

/** Ingrediente para el inventario, sin cantidades ni receta. */
export type ImportIngredientInput = { name: string; unit: IngredientUnit };

/**
 * Receta base revisada por el dueño, con cantidades por porción. `products` usa posiciones del
 * cuerpo enviado; los ingredientes van por nombre (se crean en el mismo guardado).
 */
export type ImportRecipeInput = {
  name: string;
  /** Receta base que ya tiene el negocio: solo se asigna a los productos, no se cambia. */
  existingTemplateId: string | null;
  lines: Array<{ ingredient: string; quantity: number }>;
  products: ProductRef[];
};

export type MenuImportRecipeResult = {
  name: string;
  /** `created`: receta nueva; `existing`: se asignó una que ya existía. */
  status: 'created' | 'existing';
  /** Productos a los que quedó asignada. */
  products: string[];
};

/**
 * Extras revisados por el dueño: se guardan como un grupo de opciones global y se asignan a los
 * productos (posiciones del cuerpo enviado). Si ya existe un grupo con ese nombre se suman ahí
 * las opciones que le falten.
 */
export type ImportExtraGroupInput = {
  name: string;
  existingGroupId: string | null;
  options: Array<{ name: string; price: number; minSelections: number; maxSelections: number }>;
  products: ProductRef[];
};

export type MenuImportExtraGroupResult = {
  name: string;
  /** `created`: grupo nuevo; `existing`: se sumaron a uno que ya existía. */
  status: 'created' | 'existing';
  /** Opciones agregadas al grupo. */
  options: string[];
  /** Productos a los que quedó asignado. */
  products: string[];
};

/**
 * Un producto enviado que se guarda como combo, con los productos que incluye (posiciones del
 * cuerpo enviado). Solo se arma si el producto se crea en este guardado: uno que ya existía no
 * se convierte en combo.
 */
export type ImportComboInput = {
  product: ProductRef;
  items: Array<{ product: ProductRef; quantity: number }>;
  /** El cliente elige una opción de cada grupo. Opcional: un cliente anterior no lo manda. */
  optionGroups?: Array<{ name: string; products: ProductRef[] }>;
};

export type MenuImportComboResult = {
  name: string;
  /** `created`: se guardó como combo; `existing`: ya existía con ese nombre y no se cambió. */
  status: 'created' | 'existing';
  /** Lo que incluye, p. ej. "2× Taco al pastor". */
  products: string[];
  /** Lo que el cliente elige, p. ej. "Papas: Papas a la francesa o Papas gajo". */
  options: string[];
};

export type ImportCategoryInput = {
  /** Categoría existente del menú a la que se agregan los productos; `null` para crear una. */
  existingCategoryId: string | null;
  name: string;
  products: ImportProductInput[];
};

/** Qué pasó con cada categoría enviada, en el mismo orden: el frontend lo muestra paso a paso. */
export type MenuImportCategoryResult = {
  categoryId: string;
  name: string;
  /** `created`: se creó; `existing`: se usó una que ya estaba en el menú. */
  status: 'created' | 'existing';
  createdProducts: string[];
  /** Nombres que ya existían en la categoría y no se duplicaron. */
  skippedProducts: string[];
};

export type MenuImportResult = {
  createdCategories: number;
  reusedCategories: number;
  createdProducts: number;
  /** Productos que ya existían con el mismo nombre en la categoría y no se duplicaron. */
  skippedProducts: number;
  categories: MenuImportCategoryResult[];
  ingredients: {
    created: string[];
    /** Ya estaban en el inventario (mismo nombre): no se creó otro. */
    existing: string[];
  };
  recipes: MenuImportRecipeResult[];
  /** Productos a los que se les ligaron ingredientes propios. */
  productRecipes: Array<{ product: string; ingredients: string[] }>;
  extraGroups: MenuImportExtraGroupResult[];
  combos: MenuImportComboResult[];
};

export interface MenuImportRepository {
  /** Verifica que el usuario administra el negocio y que el menú es de ese negocio. */
  assertMenuAccess(scope: MenuImportScope): Promise<void>;
  listMenuCategories(menuId: string): Promise<ExistingMenuCategory[]>;
  /** Ingredientes del inventario del negocio, incluidos los archivados. */
  listIngredients(businessId: string): Promise<ExistingIngredient[]>;
  /** Recetas base del negocio con los nombres de sus ingredientes. */
  listRecipeTemplates(businessId: string): Promise<ExistingRecipeTemplate[]>;
  /** Grupos de opciones globales activos del negocio, con los nombres de sus opciones. */
  listGlobalOptionGroups(businessId: string): Promise<ExistingGlobalOptionGroup[]>;
  /**
   * Crea categorías, productos e ingredientes en una sola transacción: o se guarda todo o nada.
   * Un ingrediente con el mismo nombre que uno del inventario no se vuelve a crear.
   */
  importCategories(
    scope: MenuImportScope,
    categories: ImportCategoryInput[],
    ingredients: ImportIngredientInput[],
    recipes: ImportRecipeInput[],
    extraGroups?: ImportExtraGroupInput[],
    combos?: ImportComboInput[],
  ): Promise<MenuImportResult>;
}
