import type { LowStockMode, StockAlertNotice, StockBlockMode } from '../../domain/stock.js';

export type IngredientUnit = 'G' | 'ML' | 'UNIT';

export type IngredientRecord = {
  id: string;
  name: string;
  unit: IngredientUnit;
  stock: number;
  parLevel: number;
  lowStockMode: LowStockMode;
  lowStockValue: number | null;
  consumptionAlertPercent: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type InventorySettingsRecord = {
  alertsEnabled: boolean;
  defaultLowStockPercent: number;
  consumptionAlertPercent: number;
  consumptionWindowHours: number;
  blockMode: StockBlockMode;
};

export type CreateIngredientInput = {
  name: string;
  unit: IngredientUnit;
  initialStock?: number;
  parLevel?: number;
  lowStockMode?: LowStockMode;
  lowStockValue?: number | null;
  consumptionAlertPercent?: number | null;
};

export type UpdateIngredientInput = Partial<Omit<CreateIngredientInput, 'initialStock' | 'unit'>>;

export type MovementInput = {
  type: 'PURCHASE' | 'WASTE' | 'ADJUSTMENT';
  /** PURCHASE/WASTE: amount to add/remove. ADJUSTMENT: the counted stock. */
  quantity: number;
  note?: string | null;
};

export type MovementRecord = {
  id: string;
  type: 'PURCHASE' | 'CONSUMPTION' | 'WASTE' | 'ADJUSTMENT';
  quantity: number;
  stockAfter: number;
  orderId: string | null;
  note: string | null;
  createdAt: Date;
};

export type RecipeTarget = {
  kind: 'product' | 'product-option' | 'global-option';
  id: string;
};

export type RecipeLineRecord = {
  ingredientId: string;
  ingredientName: string;
  unit: IngredientUnit;
  quantity: number;
};

/** Receta global: ingredientes compartidos y los productos ligados a ella. */
export type RecipeTemplateRecord = {
  id: string;
  name: string;
  lines: RecipeLineRecord[];
  productIds: string[];
  createdAt: Date;
  updatedAt: Date;
};

/** Receta global vista desde un producto ligado. */
export type ProductRecipeTemplateRecord = {
  id: string;
  name: string;
  lines: RecipeLineRecord[];
};

/** Receta de un producto con las recetas globales ligadas (lo que lee el panel de captura). */
export type ProductRecipeRecord = {
  lines: RecipeLineRecord[];
  templates: ProductRecipeTemplateRecord[];
};

export type RecipeTemplateInput = {
  name: string;
  lines: { ingredientId: string; quantity: number }[];
  productIds?: string[];
};

export type AlertRecord = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: IngredientUnit;
  kind: 'STOCK' | 'CONSUMPTION';
  level: 'LOW' | 'CRITICAL' | 'OUT' | 'HIGH';
  stock: number;
  createdAt: Date;
};

export interface InventoryRepository {
  assertAccess(userId: string, businessId: string): Promise<void>;
  listIngredients(businessId: string, search?: string): Promise<IngredientRecord[]>;
  createIngredient(
    businessId: string,
    userId: string,
    input: CreateIngredientInput,
  ): Promise<{ ingredient: IngredientRecord; notices: StockAlertNotice[] }>;
  updateIngredient(
    businessId: string,
    ingredientId: string,
    input: UpdateIngredientInput,
  ): Promise<{ ingredient: IngredientRecord; notices: StockAlertNotice[] }>;
  archiveIngredient(businessId: string, ingredientId: string): Promise<void>;
  recordMovement(
    businessId: string,
    ingredientId: string,
    userId: string,
    input: MovementInput,
  ): Promise<{
    ingredient: IngredientRecord;
    movement: MovementRecord;
    notices: StockAlertNotice[];
  }>;
  listMovements(
    businessId: string,
    ingredientId: string,
    page: number,
    limit: number,
  ): Promise<{ movements: MovementRecord[]; total: number }>;
  getRecipe(businessId: string, target: RecipeTarget): Promise<RecipeLineRecord[]>;
  /** Recetas de varios productos en una sola lectura; los que no son del negocio se omiten. */
  getProductRecipes(
    businessId: string,
    productIds: string[],
  ): Promise<Map<string, ProductRecipeRecord>>;
  setRecipe(
    businessId: string,
    target: RecipeTarget,
    lines: { ingredientId: string; quantity: number }[],
    /** Solo productos: las recetas globales ligadas. Omitido conserva las que tenía. */
    templateIds?: string[],
  ): Promise<RecipeLineRecord[]>;
  listProductTemplates(
    businessId: string,
    productId: string,
  ): Promise<ProductRecipeTemplateRecord[]>;
  listRecipeTemplates(businessId: string): Promise<RecipeTemplateRecord[]>;
  createRecipeTemplate(
    businessId: string,
    input: RecipeTemplateInput,
  ): Promise<RecipeTemplateRecord>;
  updateRecipeTemplate(
    businessId: string,
    templateId: string,
    input: Partial<RecipeTemplateInput>,
  ): Promise<RecipeTemplateRecord>;
  deleteRecipeTemplate(businessId: string, templateId: string): Promise<void>;
  getSettings(businessId: string): Promise<InventorySettingsRecord>;
  updateSettings(
    businessId: string,
    input: Partial<InventorySettingsRecord>,
  ): Promise<{ settings: InventorySettingsRecord; notices: StockAlertNotice[] }>;
  listOpenAlerts(businessId: string): Promise<AlertRecord[]>;
}
