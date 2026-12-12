import { Prisma, PrismaClient } from '@prisma/client';
import type {
  AlertRecord,
  CreateIngredientInput,
  IngredientRecord,
  InventoryRepository,
  InventorySettingsRecord,
  MovementInput,
  MovementRecord,
  ProductRecipeRecord,
  ProductRecipeTemplateRecord,
  RecipeLineRecord,
  RecipeTarget,
  RecipeTemplateInput,
  RecipeTemplateRecord,
  UpdateIngredientInput,
} from '../../application/ports/InventoryRepository.js';
import {
  IngredientAlreadyExistsError,
  IngredientNotFoundError,
  InventoryBusinessAccessError,
  RecipeIngredientInvalidError,
  RecipeTargetNotFoundError,
  RecipeTemplateAlreadyExistsError,
  RecipeTemplateNotFoundError,
  RecipeTemplateProductInvalidError,
} from '../../domain/errors.js';
import { roundQuantity, type StockAlertNotice } from '../../domain/stock.js';
import {
  applyStockChange,
  evaluateStockAlerts,
  loadInventorySettings,
  type Tx,
} from './stockLedger.js';

type IngredientRow = Prisma.IngredientGetPayload<object>;

const toIngredient = (row: IngredientRow): IngredientRecord => ({
  id: row.id,
  name: row.name,
  unit: row.unit,
  stock: row.stock.toNumber(),
  parLevel: row.parLevel.toNumber(),
  lowStockMode: row.lowStockMode,
  lowStockValue: row.lowStockValue?.toNumber() ?? null,
  consumptionAlertPercent: row.consumptionAlertPercent?.toNumber() ?? null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toMovement = (row: Prisma.StockMovementGetPayload<object>): MovementRecord => ({
  id: row.id,
  type: row.type,
  quantity: row.quantity.toNumber(),
  stockAfter: row.stockAfter.toNumber(),
  orderId: row.orderId,
  note: row.note,
  createdAt: row.createdAt,
});

export class PrismaInventoryRepository implements InventoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async assertAccess(userId: string, businessId: string) {
    const business = await this.prisma.business.findFirst({
      where: { id: businessId, users: { some: { id: userId } } },
      select: { id: true },
    });
    if (!business) throw new InventoryBusinessAccessError();
  }

  async listIngredients(businessId: string, search?: string) {
    const rows = await this.prisma.ingredient.findMany({
      where: {
        businessId,
        archivedAt: null,
        ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
      },
      orderBy: { name: 'asc' },
    });
    return rows.map(toIngredient);
  }

  async createIngredient(businessId: string, userId: string, input: CreateIngredientInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.ingredient.create({
          data: {
            businessId,
            name: input.name,
            unit: input.unit,
            parLevel: Math.max(input.parLevel ?? 0, input.initialStock ?? 0),
            lowStockMode: input.lowStockMode ?? 'PERCENT',
            lowStockValue: input.lowStockValue ?? null,
            consumptionAlertPercent: input.consumptionAlertPercent ?? null,
          },
        });
        if (input.initialStock && input.initialStock > 0)
          await applyStockChange(tx, {
            businessId,
            ingredientId: created.id,
            type: 'PURCHASE',
            delta: input.initialStock,
            userId,
            note: 'Stock inicial',
          });
        const fresh = await tx.ingredient.findUniqueOrThrow({ where: { id: created.id } });
        return { ingredient: toIngredient(fresh), notices: [] as StockAlertNotice[] };
      });
    } catch (error) {
      if (isUniqueError(error)) throw new IngredientAlreadyExistsError();
      throw error;
    }
  }

  async updateIngredient(businessId: string, ingredientId: string, input: UpdateIngredientInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const result = await tx.ingredient.updateMany({
          where: { id: ingredientId, businessId, archivedAt: null },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.parLevel !== undefined ? { parLevel: input.parLevel } : {}),
            ...(input.lowStockMode !== undefined ? { lowStockMode: input.lowStockMode } : {}),
            ...(input.lowStockValue !== undefined ? { lowStockValue: input.lowStockValue } : {}),
            ...(input.consumptionAlertPercent !== undefined
              ? { consumptionAlertPercent: input.consumptionAlertPercent }
              : {}),
          },
        });
        if (result.count !== 1) throw new IngredientNotFoundError();
        const ingredient = await tx.ingredient.findUniqueOrThrow({ where: { id: ingredientId } });
        // Thresholds changed, so the ingredient may have crossed (or left) one.
        const notices = await evaluateStockAlerts(
          tx,
          businessId,
          [ingredientId],
          await loadInventorySettings(tx, businessId),
        );
        return { ingredient: toIngredient(ingredient), notices };
      });
    } catch (error) {
      if (isUniqueError(error)) throw new IngredientAlreadyExistsError();
      throw error;
    }
  }

  async archiveIngredient(businessId: string, ingredientId: string) {
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.ingredient.updateMany({
        where: { id: ingredientId, businessId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (result.count !== 1) throw new IngredientNotFoundError();
      // An archived ingredient stops being tracked: it leaves recipes and alerts.
      await tx.recipeItem.deleteMany({ where: { ingredientId } });
      await tx.stockAlert.updateMany({
        where: { ingredientId, resolvedAt: null },
        data: { resolvedAt: new Date() },
      });
    });
  }

  async recordMovement(
    businessId: string,
    ingredientId: string,
    userId: string,
    input: MovementInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Locks the row so an adjustment computes its delta from the real current stock.
      const locked = await tx.$queryRaw<{ stock: Prisma.Decimal }[]>`
        SELECT "stock" FROM "Ingredient"
        WHERE "id" = ${ingredientId} AND "businessId" = ${businessId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (locked.length !== 1) throw new IngredientNotFoundError();
      const current = new Prisma.Decimal(locked[0]!.stock).toNumber();

      const delta =
        input.type === 'PURCHASE'
          ? input.quantity
          : input.type === 'WASTE'
            ? -input.quantity
            : roundQuantity(input.quantity - current);
      const { ingredient, movement } = await applyStockChange(tx, {
        businessId,
        ingredientId,
        type: input.type,
        delta,
        userId,
        note: input.note,
      });
      let result = ingredient;
      // A purchase that exceeds the reference level becomes the new "full" level,
      // so percentage thresholds work without configuring a par level first.
      if (input.type === 'PURCHASE' && ingredient.stock.greaterThan(ingredient.parLevel))
        result = await tx.ingredient.update({
          where: { id: ingredientId },
          data: { parLevel: ingredient.stock },
        });
      const notices = await evaluateStockAlerts(
        tx,
        businessId,
        [ingredientId],
        await loadInventorySettings(tx, businessId),
      );
      return { ingredient: toIngredient(result), movement: toMovement(movement), notices };
    });
  }

  async listMovements(businessId: string, ingredientId: string, page: number, limit: number) {
    const where = { businessId, ingredientId };
    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return { movements: rows.map(toMovement), total };
  }

  async getRecipe(businessId: string, target: RecipeTarget) {
    await this.assertTarget(this.prisma, businessId, target);
    return this.readRecipe(this.prisma, target);
  }

  async getProductRecipes(businessId: string, productIds: string[]) {
    const ids = [...new Set(productIds)];
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, businessId },
      select: { id: true },
    });
    const valid = products.map((product) => product.id);
    const [items, links] = await Promise.all([
      this.prisma.recipeItem.findMany({
        where: { productId: { in: valid } },
        include: { ingredient: { select: { name: true, unit: true } } },
        orderBy: { ingredient: { name: 'asc' } },
      }),
      this.prisma.productRecipeTemplate.findMany({
        where: { productId: { in: valid }, template: { businessId } },
        include: { template: { include: templateLinesInclude } },
        orderBy: { template: { name: 'asc' } },
      }),
    ]);
    const recipes = new Map<string, ProductRecipeRecord>(
      valid.map((id) => [id, { lines: [], templates: [] }]),
    );
    for (const row of items) {
      if (row.productId) recipes.get(row.productId)?.lines.push(toRecipeLine(row));
    }
    for (const { productId, template } of links) {
      recipes.get(productId)?.templates.push({
        id: template.id,
        name: template.name,
        lines: template.recipeItems.map(toRecipeLine),
      });
    }
    return recipes;
  }

  async setRecipe(
    businessId: string,
    target: RecipeTarget,
    lines: { ingredientId: string; quantity: number }[],
    templateIds?: string[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertTarget(tx, businessId, target);
      await this.replaceLines(tx, businessId, recipeOwner(target), lines);
      if (target.kind === 'product' && templateIds) {
        const valid = await tx.recipeTemplate.count({
          where: { id: { in: templateIds }, businessId },
        });
        if (valid !== templateIds.length) throw new RecipeTemplateNotFoundError();
        await tx.productRecipeTemplate.deleteMany({ where: { productId: target.id } });
        if (templateIds.length > 0)
          await tx.productRecipeTemplate.createMany({
            data: templateIds.map((templateId) => ({ productId: target.id, templateId })),
          });
      }
      return this.readRecipe(tx, target);
    });
  }

  async listProductTemplates(
    businessId: string,
    productId: string,
  ): Promise<ProductRecipeTemplateRecord[]> {
    const links = await this.prisma.productRecipeTemplate.findMany({
      where: { productId, template: { businessId } },
      include: { template: { include: templateLinesInclude } },
      orderBy: { template: { name: 'asc' } },
    });
    return links.map(({ template }) => ({
      id: template.id,
      name: template.name,
      lines: template.recipeItems.map(toRecipeLine),
    }));
  }

  async listRecipeTemplates(businessId: string) {
    const rows = await this.prisma.recipeTemplate.findMany({
      where: { businessId },
      include: templateInclude,
      orderBy: { name: 'asc' },
    });
    return rows.map(toTemplate);
  }

  async createRecipeTemplate(businessId: string, input: RecipeTemplateInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertTemplateNameFree(tx, businessId, input.name);
        const template = await tx.recipeTemplate.create({
          data: { businessId, name: input.name },
        });
        await this.replaceLines(tx, businessId, { recipeTemplateId: template.id }, input.lines);
        if (input.productIds)
          await this.replaceTemplateProducts(tx, businessId, template.id, input.productIds);
        return this.readTemplate(tx, businessId, template.id);
      });
    } catch (error) {
      if (isUniqueError(error)) throw new RecipeTemplateAlreadyExistsError();
      throw error;
    }
  }

  async updateRecipeTemplate(
    businessId: string,
    templateId: string,
    input: Partial<RecipeTemplateInput>,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.readTemplate(tx, businessId, templateId);
        if (input.name !== undefined) {
          await this.assertTemplateNameFree(tx, businessId, input.name, templateId);
          await tx.recipeTemplate.update({
            where: { id: templateId },
            data: { name: input.name },
          });
        }
        if (input.lines)
          await this.replaceLines(tx, businessId, { recipeTemplateId: templateId }, input.lines);
        if (input.productIds)
          await this.replaceTemplateProducts(tx, businessId, templateId, input.productIds);
        // Toca updatedAt aunque solo cambien ingredientes o productos.
        await tx.recipeTemplate.update({
          where: { id: templateId },
          data: { updatedAt: new Date() },
        });
        return this.readTemplate(tx, businessId, templateId);
      });
    } catch (error) {
      if (isUniqueError(error)) throw new RecipeTemplateAlreadyExistsError();
      throw error;
    }
  }

  async deleteRecipeTemplate(businessId: string, templateId: string) {
    // Sus renglones y ligas a productos se borran en cascada.
    const { count } = await this.prisma.recipeTemplate.deleteMany({
      where: { id: templateId, businessId },
    });
    if (count === 0) throw new RecipeTemplateNotFoundError();
  }

  /** Reemplaza los renglones de una receta (producto, opción o receta global). */
  private async replaceLines(
    tx: Tx,
    businessId: string,
    owner: ReturnType<typeof recipeOwner> | { recipeTemplateId: string },
    lines: { ingredientId: string; quantity: number }[],
  ) {
    const ids = [...new Set(lines.map((line) => line.ingredientId))];
    if (ids.length !== lines.length) throw new RecipeIngredientInvalidError();
    const valid = await tx.ingredient.count({
      where: { id: { in: ids }, businessId, archivedAt: null },
    });
    if (valid !== ids.length) throw new RecipeIngredientInvalidError();

    await tx.recipeItem.deleteMany({ where: owner });
    if (lines.length > 0)
      await tx.recipeItem.createMany({
        data: lines.map((line) => ({
          businessId,
          ingredientId: line.ingredientId,
          quantity: line.quantity,
          ...owner,
        })),
      });
  }

  private async replaceTemplateProducts(
    tx: Tx,
    businessId: string,
    templateId: string,
    productIds: string[],
  ) {
    const valid = await tx.product.count({ where: { id: { in: productIds }, businessId } });
    if (valid !== productIds.length) throw new RecipeTemplateProductInvalidError();
    await tx.productRecipeTemplate.deleteMany({ where: { templateId } });
    if (productIds.length > 0)
      await tx.productRecipeTemplate.createMany({
        data: productIds.map((productId) => ({ productId, templateId })),
      });
  }

  /** Nombres únicos sin importar mayúsculas ni espacios de más ("Base gordita" = "base  Gordita"). */
  private async assertTemplateNameFree(
    tx: Tx,
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await tx.recipeTemplate.findFirst({
      where: {
        businessId,
        name: { equals: name.trim(), mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new RecipeTemplateAlreadyExistsError();
  }

  private async readTemplate(
    db: PrismaClient | Tx,
    businessId: string,
    templateId: string,
  ): Promise<RecipeTemplateRecord> {
    const row = await db.recipeTemplate.findFirst({
      where: { id: templateId, businessId },
      include: templateInclude,
    });
    if (!row) throw new RecipeTemplateNotFoundError();
    return toTemplate(row);
  }

  async getSettings(businessId: string): Promise<InventorySettingsRecord> {
    return loadInventorySettings(this.prisma, businessId);
  }

  async updateSettings(businessId: string, input: Partial<InventorySettingsRecord>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.inventorySettings.upsert({
        where: { businessId },
        create: { businessId, ...input },
        update: input,
      });
      const settings = await loadInventorySettings(tx, businessId);
      // New thresholds may change which ingredients are low, so re-check them all.
      const active = await tx.ingredient.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true },
      });
      const notices = await evaluateStockAlerts(
        tx,
        businessId,
        active.map((row) => row.id),
        settings,
      );
      return { settings, notices };
    });
  }

  async listOpenAlerts(businessId: string): Promise<AlertRecord[]> {
    const rows = await this.prisma.stockAlert.findMany({
      where: { businessId, resolvedAt: null, ingredient: { archivedAt: null } },
      include: { ingredient: { select: { name: true, unit: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      ingredientId: row.ingredientId,
      ingredientName: row.ingredient.name,
      unit: row.ingredient.unit,
      kind: row.kind,
      level: row.level,
      stock: row.stock.toNumber(),
      createdAt: row.createdAt,
    }));
  }

  private async assertTarget(db: PrismaClient | Tx, businessId: string, target: RecipeTarget) {
    const found =
      target.kind === 'product'
        ? await db.product.count({ where: { id: target.id, businessId } })
        : target.kind === 'product-option'
          ? await db.productOption.count({
              where: { id: target.id, optionGroup: { product: { businessId } } },
            })
          : await db.globalOption.count({ where: { id: target.id, group: { businessId } } });
    if (found !== 1) throw new RecipeTargetNotFoundError();
  }

  private async readRecipe(
    db: PrismaClient | Tx,
    target: RecipeTarget,
  ): Promise<RecipeLineRecord[]> {
    const rows = await db.recipeItem.findMany({
      where: recipeOwner(target),
      include: { ingredient: { select: { name: true, unit: true } } },
      orderBy: { ingredient: { name: 'asc' } },
    });
    return rows.map((row) => ({
      ingredientId: row.ingredientId,
      ingredientName: row.ingredient.name,
      unit: row.ingredient.unit,
      quantity: row.quantity.toNumber(),
    }));
  }
}

const templateLinesInclude = {
  recipeItems: {
    include: { ingredient: { select: { name: true, unit: true } } },
    orderBy: { ingredient: { name: 'asc' } },
  },
} satisfies Prisma.RecipeTemplateInclude;

const templateInclude = {
  ...templateLinesInclude,
  products: { select: { productId: true } },
} satisfies Prisma.RecipeTemplateInclude;

type RecipeLineRow = {
  ingredientId: string;
  quantity: Prisma.Decimal;
  ingredient: { name: string; unit: RecipeLineRecord['unit'] };
};

function toRecipeLine(row: RecipeLineRow): RecipeLineRecord {
  return {
    ingredientId: row.ingredientId,
    ingredientName: row.ingredient.name,
    unit: row.ingredient.unit,
    quantity: row.quantity.toNumber(),
  };
}

function toTemplate(
  row: Prisma.RecipeTemplateGetPayload<{ include: typeof templateInclude }>,
): RecipeTemplateRecord {
  return {
    id: row.id,
    name: row.name,
    lines: row.recipeItems.map(toRecipeLine),
    productIds: row.products.map((link) => link.productId),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function recipeOwner(target: RecipeTarget) {
  if (target.kind === 'product') return { productId: target.id };
  if (target.kind === 'product-option') return { productOptionId: target.id };
  return { globalOptionId: target.id };
}

function isUniqueError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
