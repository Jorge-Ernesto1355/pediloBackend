import { Prisma, ProductType, type PrismaClient } from '@prisma/client';
import {
  MenuImportAccessDeniedError,
  MenuImportBusinessNotFoundError,
  MenuImportCategoryNotFoundError,
  MenuImportCategoryRejectedError,
  MenuImportComboInvalidError,
  MenuImportExtraGroupInvalidError,
  MenuImportExtraGroupsLimitError,
  MenuImportInvalidItemsError,
  MenuImportMenuNotFoundError,
  MenuImportRecipeInvalidError,
} from '../../domain/errors/MenuImportErrors.js';
import type { ExistingRecipeTemplate } from '../../domain/RecipeSuggestions.js';
import { EXTRA_GROUP_LIMITS, type ExistingGlobalOptionGroup } from '../../domain/ExtraGroups.js';
import {
  comparisonKey,
  type ExistingIngredient,
  type ExistingMenuCategory,
} from '../../domain/MenuDraft.js';
import type {
  ImportCategoryInput,
  ImportComboInput,
  ImportExtraGroupInput,
  ImportIngredientInput,
  ImportRecipeInput,
  MenuImportRepository,
  MenuImportResult,
  MenuImportScope,
} from '../../application/ports/MenuImportRepository.js';

export class PrismaMenuImportRepository implements MenuImportRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async assertMenuAccess({ ownerUserId, businessId, menuId }: MenuImportScope): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: { businessId: true },
    });
    if (!user?.businessId) throw new MenuImportBusinessNotFoundError();
    if (user.businessId !== businessId) throw new MenuImportAccessDeniedError();
    const menu = await this.prisma.menu.findFirst({
      where: { id: menuId, businessId },
      select: { id: true },
    });
    if (!menu) throw new MenuImportMenuNotFoundError();
  }

  async listMenuCategories(menuId: string): Promise<ExistingMenuCategory[]> {
    return this.prisma.category.findMany({
      where: { menuId },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async listIngredients(businessId: string): Promise<ExistingIngredient[]> {
    return this.prisma.ingredient.findMany({
      where: { businessId },
      select: { id: true, name: true, unit: true },
      orderBy: { name: 'asc' },
    });
  }

  async listRecipeTemplates(businessId: string): Promise<ExistingRecipeTemplate[]> {
    const templates = await this.prisma.recipeTemplate.findMany({
      where: { businessId },
      select: {
        id: true,
        name: true,
        recipeItems: { select: { ingredient: { select: { name: true } } } },
      },
    });
    return templates.map((template) => ({
      id: template.id,
      name: template.name,
      ingredientNames: template.recipeItems.map((item) => item.ingredient.name),
    }));
  }

  async listGlobalOptionGroups(businessId: string): Promise<ExistingGlobalOptionGroup[]> {
    const groups = await this.prisma.globalOptionGroup.findMany({
      where: { businessId, archivedAt: null },
      select: { id: true, name: true, options: { select: { name: true } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return groups.map((group) => ({
      id: group.id,
      name: group.name,
      optionNames: group.options.map((option) => option.name),
    }));
  }

  async importCategories(
    { businessId, menuId }: MenuImportScope,
    categories: ImportCategoryInput[],
    ingredients: ImportIngredientInput[] = [],
    recipes: ImportRecipeInput[] = [],
    extraGroups: ImportExtraGroupInput[] = [],
    combos: ImportComboInput[] = [],
  ): Promise<MenuImportResult> {
    return this.prisma.$transaction(
      async (transaction) => {
        const result: MenuImportResult = {
          createdCategories: 0,
          reusedCategories: 0,
          createdProducts: 0,
          skippedProducts: 0,
          categories: [],
          ingredients: { created: [], existing: [] },
          recipes: [],
          productRecipes: [],
          extraGroups: [],
          combos: [],
        };
        // Los combos se crean ya con su tipo: así nunca quedan como producto normal a medias.
        const comboRefs = new Set(
          combos.map((combo) => `${combo.product.categoryIndex}:${combo.product.productIndex}`),
        );
        // Productos creados en este guardado (los que ya existían no se convierten en combo).
        const createdRefs = new Set<string>();
        const linksProducts =
          combos.length > 0 ||
          recipes.length > 0 ||
          extraGroups.some((group) => group.products.length > 0) ||
          categories.some((category) =>
            category.products.some((product) => (product.ingredients ?? []).length > 0),
          );
        // Id de cada producto enviado (creado o ya existente), por posición: las recetas lo usan.
        const productIds: Array<Array<{ id: string; name: string } | undefined>> = [];
        const menuCategories = await transaction.category.findMany({
          where: { menuId },
          select: { id: true, name: true, sortOrder: true },
        });
        let nextCategoryOrder =
          menuCategories.reduce((max, category) => Math.max(max, category.sortOrder), -1) + 1;
        const categoryIdsByKey = new Map(
          menuCategories.map((category) => [comparisonKey(category.name), category.id]),
        );
        const menuCategoryIds = new Set(menuCategories.map((category) => category.id));
        const reused = new Set<string>();

        for (const [categoryIndex, input] of categories.entries()) {
          let categoryId: string;
          let status: 'created' | 'existing' = 'existing';
          if (input.existingCategoryId) {
            if (!menuCategoryIds.has(input.existingCategoryId))
              throw new MenuImportCategoryNotFoundError(categoryIndex);
            categoryId = input.existingCategoryId;
          } else {
            // Si ya hay una categoría con ese nombre en el menú se reutiliza en vez de duplicarla.
            const sameName = categoryIdsByKey.get(comparisonKey(input.name));
            if (sameName) {
              categoryId = sameName;
            } else {
              const sortOrder = nextCategoryOrder++;
              const created = await forCategory(categoryIndex, () =>
                transaction.category.create({
                  data: { businessId, menuId, name: input.name, sortOrder },
                  select: { id: true },
                }),
              );
              categoryId = created.id;
              status = 'created';
              categoryIdsByKey.set(comparisonKey(input.name), categoryId);
              result.createdCategories += 1;
            }
          }
          if (menuCategoryIds.has(categoryId) && !reused.has(categoryId)) {
            reused.add(categoryId);
            result.reusedCategories += 1;
          }

          const existingProducts = await transaction.product.findMany({
            where: { categoryId },
            select: { name: true, sortOrder: true },
          });
          const takenNames = new Set(
            existingProducts.map((product) => comparisonKey(product.name)),
          );
          let nextProductOrder =
            existingProducts.reduce((max, product) => Math.max(max, product.sortOrder), -1) + 1;
          const rows: Prisma.ProductCreateManyInput[] = [];
          const skippedNames: string[] = [];
          for (const [productIndex, product] of input.products.entries()) {
            const key = comparisonKey(product.name);
            if (takenNames.has(key)) {
              result.skippedProducts += 1;
              skippedNames.push(product.name);
              continue;
            }
            takenNames.add(key);
            const ref = `${categoryIndex}:${productIndex}`;
            createdRefs.add(ref);
            rows.push({
              businessId,
              categoryId,
              name: product.name,
              description: product.description,
              price: product.price,
              sortOrder: nextProductOrder++,
              ...(comboRefs.has(ref) ? { type: ProductType.COMBO } : {}),
            });
          }
          if (rows.length > 0) {
            const created = await forCategory(categoryIndex, () =>
              transaction.product.createMany({ data: rows }),
            );
            result.createdProducts += created.count;
          }
          if (linksProducts) {
            const saved = await transaction.product.findMany({
              where: { categoryId },
              select: { id: true, name: true },
            });
            const byName = new Map(saved.map((product) => [comparisonKey(product.name), product]));
            productIds[categoryIndex] = input.products.map((product) =>
              byName.get(comparisonKey(product.name)),
            );
          }
          result.categories.push({
            categoryId,
            name: menuCategories.find((category) => category.id === categoryId)?.name ?? input.name,
            status,
            createdProducts: rows.map((row) => row.name),
            skippedProducts: skippedNames,
          });
        }
        result.ingredients = await addIngredients(transaction, businessId, ingredients);
        result.recipes = await addRecipes(transaction, businessId, recipes, productIds);
        result.productRecipes = await addProductIngredients(
          transaction,
          businessId,
          categories,
          productIds,
        );
        result.extraGroups = await addExtraGroups(transaction, businessId, extraGroups, productIds);
        result.combos = await addCombos(transaction, businessId, combos, productIds, createdRefs);
        return result;
      },
      // Un menú grande son decenas de consultas: más margen que los 5 s por defecto.
      { maxWait: 10_000, timeout: 30_000 },
    );
  }
}

/**
 * Agrega al inventario los ingredientes que todavía no tiene. Un nombre que ya existe (aunque
 * cambie en mayúsculas o acentos) no se crea otra vez ni marca error; si estaba archivado se
 * restaura, porque el dueño lo acaba de pedir.
 */
async function addIngredients(
  transaction: Prisma.TransactionClient,
  businessId: string,
  ingredients: ImportIngredientInput[],
): Promise<MenuImportResult['ingredients']> {
  const outcome: MenuImportResult['ingredients'] = { created: [], existing: [] };
  if (ingredients.length === 0) return outcome;
  const current = await transaction.ingredient.findMany({
    where: { businessId },
    select: { id: true, name: true, archivedAt: true },
  });
  const byKey = new Map(current.map((item) => [comparisonKey(item.name), item]));
  const restore: string[] = [];
  const sent = new Set<string>();
  const rows: Prisma.IngredientCreateManyInput[] = [];
  for (const ingredient of ingredients) {
    const key = comparisonKey(ingredient.name);
    // El mismo ingrediente enviado dos veces cuenta una sola vez.
    if (sent.has(key)) continue;
    sent.add(key);
    const existing = byKey.get(key);
    if (existing) {
      outcome.existing.push(existing.name);
      if (existing.archivedAt) restore.push(existing.id);
      continue;
    }
    rows.push({ businessId, name: ingredient.name, unit: ingredient.unit });
    outcome.created.push(ingredient.name);
  }
  // skipDuplicates: si otra pestaña creó el mismo ingrediente justo ahora, no falla el guardado.
  if (rows.length > 0)
    await transaction.ingredient.createMany({ data: rows, skipDuplicates: true });
  if (restore.length > 0)
    await transaction.ingredient.updateMany({
      where: { id: { in: restore }, businessId },
      data: { archivedAt: null },
    });
  return outcome;
}

/**
 * Crea las recetas base revisadas (o reutiliza la que el negocio ya tenía) y las asigna a los
 * productos. Va después de crear productos e ingredientes, en la misma transacción. Si dos
 * recetas nuevas chocan de nombre con una existente, se numera ("Base de Tacos 2") en vez de
 * fallar.
 */
async function addRecipes(
  transaction: Prisma.TransactionClient,
  businessId: string,
  recipes: ImportRecipeInput[],
  productIds: Array<Array<{ id: string; name: string } | undefined>>,
): Promise<MenuImportResult['recipes']> {
  if (recipes.length === 0) return [];
  // Solo ingredientes activos, igual que una receta creada desde Inventario.
  const ingredients = await transaction.ingredient.findMany({
    where: { businessId, archivedAt: null },
    select: { id: true, name: true },
  });
  const ingredientIds = new Map(ingredients.map((item) => [comparisonKey(item.name), item.id]));
  const templates = await transaction.recipeTemplate.findMany({
    where: { businessId },
    select: { id: true, name: true },
  });
  const takenNames = new Set(templates.map((template) => comparisonKey(template.name)));

  const results: MenuImportResult['recipes'] = [];
  for (const [recipeIndex, recipe] of recipes.entries()) {
    const products = recipe.products.map(
      (ref) => productIds[ref.categoryIndex]?.[ref.productIndex],
    );
    if (products.some((product) => !product)) throw new MenuImportRecipeInvalidError(recipeIndex);
    const targets = [...new Map(products.map((product) => [product!.id, product!])).values()];

    let templateId: string;
    let name: string;
    if (recipe.existingTemplateId) {
      const existing = templates.find((template) => template.id === recipe.existingTemplateId);
      if (!existing) throw new MenuImportRecipeInvalidError(recipeIndex);
      templateId = existing.id;
      name = existing.name;
    } else {
      const lines = recipe.lines.map((line) => ({
        ingredientId: ingredientIds.get(comparisonKey(line.ingredient)),
        quantity: line.quantity,
      }));
      const distinct = new Set(lines.map((line) => line.ingredientId));
      if (
        lines.length === 0 ||
        lines.some((line) => !line.ingredientId) ||
        distinct.size !== lines.length
      )
        throw new MenuImportRecipeInvalidError(recipeIndex);
      name = freeName(recipe.name, takenNames);
      takenNames.add(comparisonKey(name));
      const created = await transaction.recipeTemplate.create({
        data: { businessId, name },
        select: { id: true },
      });
      templateId = created.id;
      await transaction.recipeItem.createMany({
        data: lines.map((line) => ({
          businessId,
          ingredientId: line.ingredientId!,
          quantity: line.quantity,
          recipeTemplateId: templateId,
        })),
      });
    }
    await transaction.productRecipeTemplate.createMany({
      data: targets.map((product) => ({ productId: product.id, templateId })),
      skipDuplicates: true,
    });
    results.push({
      name,
      status: recipe.existingTemplateId ? 'existing' : 'created',
      products: targets.map((product) => product.name),
    });
  }
  return results;
}

/**
 * Liga a cada producto sus ingredientes propios con su cantidad (su receta, como en Inventario).
 * Si el producto ya existía y ya tenía ese ingrediente en su receta, se respeta la cantidad que
 * tenía.
 */
async function addProductIngredients(
  transaction: Prisma.TransactionClient,
  businessId: string,
  categories: ImportCategoryInput[],
  productIds: Array<Array<{ id: string; name: string } | undefined>>,
): Promise<MenuImportResult['productRecipes']> {
  const wanted = categories.flatMap((category, categoryIndex) =>
    category.products.flatMap((product, productIndex) =>
      (product.ingredients ?? []).length > 0
        ? [{ categoryIndex, productIndex, lines: product.ingredients ?? [] }]
        : [],
    ),
  );
  if (wanted.length === 0) return [];
  const ingredients = await transaction.ingredient.findMany({
    where: { businessId, archivedAt: null },
    select: { id: true, name: true },
  });
  const byKey = new Map(ingredients.map((item) => [comparisonKey(item.name), item]));

  const rows: Prisma.RecipeItemCreateManyInput[] = [];
  const results: MenuImportResult['productRecipes'] = [];
  const done = new Set<string>();
  for (const { categoryIndex, productIndex, lines } of wanted) {
    const product = productIds[categoryIndex]?.[productIndex];
    const resolved = lines.map((line) => byKey.get(comparisonKey(line.ingredient)));
    if (!product || resolved.some((item) => !item))
      throw new MenuImportInvalidItemsError([
        { categoryIndex, productIndex, field: 'ingredients', reason: 'not_found' },
      ]);
    // El mismo producto enviado dos veces (nombre repetido) se liga una sola vez.
    if (done.has(product.id)) continue;
    done.add(product.id);
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const ingredient = resolved[index]!;
      if (seen.has(ingredient.id)) return;
      seen.add(ingredient.id);
      rows.push({
        businessId,
        ingredientId: ingredient.id,
        quantity: line.quantity,
        productId: product.id,
      });
    });
    results.push({
      product: product.name,
      ingredients: [...seen].map((id) => ingredients.find((item) => item.id === id)!.name),
    });
  }
  // skipDuplicates: un producto que ya tenía ese ingrediente conserva su cantidad.
  if (rows.length > 0)
    await transaction.recipeItem.createMany({ data: rows, skipDuplicates: true });
  return results;
}

/**
 * Guarda los extras como grupos de opciones globales y los asigna a los productos. Un grupo con
 * el mismo nombre que uno activo del negocio no se duplica: se le suman las opciones que le
 * falten. Las asignaciones que ya existían se conservan.
 */
async function addExtraGroups(
  transaction: Prisma.TransactionClient,
  businessId: string,
  groups: ImportExtraGroupInput[],
  productIds: Array<Array<{ id: string; name: string } | undefined>>,
): Promise<MenuImportResult['extraGroups']> {
  if (groups.length === 0) return [];
  const current = await transaction.globalOptionGroup.findMany({
    where: { businessId, archivedAt: null },
    select: {
      id: true,
      name: true,
      sortOrder: true,
      options: { select: { name: true, sortOrder: true } },
    },
  });
  const byKey = new Map(current.map((group) => [comparisonKey(group.name), group]));
  let activeGroups = current.length;
  let nextGroupOrder = current.reduce((max, group) => Math.max(max, group.sortOrder), -1) + 1;

  const results: MenuImportResult['extraGroups'] = [];
  for (const [groupIndex, input] of groups.entries()) {
    const products = input.products.map((ref) => productIds[ref.categoryIndex]?.[ref.productIndex]);
    if (products.some((product) => !product))
      throw new MenuImportExtraGroupInvalidError(groupIndex);
    const targets = [...new Map(products.map((product) => [product!.id, product!])).values()];

    const existing = input.existingGroupId
      ? current.find((group) => group.id === input.existingGroupId)
      : byKey.get(comparisonKey(input.name));
    if (input.existingGroupId && !existing) throw new MenuImportExtraGroupInvalidError(groupIndex);

    let groupId: string;
    let added: string[];
    if (existing) {
      const taken = new Set(existing.options.map((option) => comparisonKey(option.name)));
      const missing = input.options.filter((option) => {
        const key = comparisonKey(option.name);
        if (taken.has(key)) return false;
        taken.add(key);
        return true;
      });
      if (existing.options.length + missing.length > EXTRA_GROUP_LIMITS.maxOptionsPerGroup)
        throw new MenuImportExtraGroupInvalidError(groupIndex);
      const firstOrder =
        existing.options.reduce((max, option) => Math.max(max, option.sortOrder), -1) + 1;
      if (missing.length > 0)
        await transaction.globalOption.createMany({
          data: missing.map((option, index) => ({
            groupId: existing.id,
            ...optionData(option),
            sortOrder: firstOrder + index,
          })),
        });
      existing.options.push(
        ...missing.map((option, index) => ({ name: option.name, sortOrder: firstOrder + index })),
      );
      groupId = existing.id;
      added = missing.map((option) => option.name);
    } else {
      if (activeGroups >= EXTRA_GROUP_LIMITS.maxGroups)
        throw new MenuImportExtraGroupsLimitError(EXTRA_GROUP_LIMITS.maxGroups);
      const names = new Set<string>();
      const options = input.options.filter((option) => {
        const key = comparisonKey(option.name);
        if (names.has(key)) return false;
        names.add(key);
        return true;
      });
      const created = await transaction.globalOptionGroup.create({
        data: {
          businessId,
          name: input.name,
          isRequired: false,
          minSelections: 0,
          // Lo que más se puede elegir en total; el límite real lo pone cada extra.
          maxSelections: Math.min(
            100,
            Math.max(
              1,
              options.reduce((total, option) => total + option.maxSelections, 0),
            ),
          ),
          sortOrder: nextGroupOrder++,
          options: {
            create: options.map((option, index) => ({ ...optionData(option), sortOrder: index })),
          },
        },
        select: { id: true },
      });
      activeGroups += 1;
      groupId = created.id;
      added = options.map((option) => option.name);
      // Otro grupo enviado con el mismo nombre se suma a este en vez de crear otro.
      const saved = {
        id: groupId,
        name: input.name,
        sortOrder: nextGroupOrder - 1,
        options: options.map((option, index) => ({ name: option.name, sortOrder: index })),
      };
      current.push(saved);
      byKey.set(comparisonKey(input.name), saved);
    }

    if (targets.length > 0) {
      const linked = await transaction.productGlobalOptionGroup.count({ where: { groupId } });
      await transaction.productGlobalOptionGroup.createMany({
        data: targets.map((product, index) => ({
          productId: product.id,
          groupId,
          sortOrder: linked + index,
        })),
        skipDuplicates: true,
      });
    }
    // Como al editarlo en el panel: otra pestaña con el grupo abierto debe recargarlo.
    await transaction.globalOptionGroup.update({
      where: { id: groupId },
      data: { version: { increment: 1 } },
      select: { id: true },
    });
    results.push({
      name: existing?.name ?? input.name,
      status: existing ? 'existing' : 'created',
      options: added,
      products: targets.map((product) => product.name),
    });
  }
  return results;
}

/**
 * Liga a cada combo los productos que incluye, con su cantidad. Va después de crear todos los
 * productos, en la misma transacción. Un combo cuyo producto ya existía (mismo nombre en la
 * categoría) no se toca: se reporta como `existing`.
 */
async function addCombos(
  transaction: Prisma.TransactionClient,
  businessId: string,
  combos: ImportComboInput[],
  productIds: Array<Array<{ id: string; name: string } | undefined>>,
  createdRefs: Set<string>,
): Promise<MenuImportResult['combos']> {
  if (combos.length === 0) return [];
  const resolved = combos.map((combo, comboIndex) => {
    const product = productIds[combo.product.categoryIndex]?.[combo.product.productIndex];
    const items = combo.items.map((item) => ({
      product: productIds[item.product.categoryIndex]?.[item.product.productIndex],
      quantity: item.quantity,
    }));
    const groups = (combo.optionGroups ?? []).map((group) => ({
      name: group.name,
      products: group.products.map((ref) => productIds[ref.categoryIndex]?.[ref.productIndex]),
    }));
    if (
      !product ||
      items.some((item) => !item.product) ||
      groups.some((group) => group.products.some((choice) => !choice))
    )
      throw new MenuImportComboInvalidError(comboIndex);
    return {
      comboIndex,
      product,
      created: createdRefs.has(`${combo.product.categoryIndex}:${combo.product.productIndex}`),
      items: items as Array<{ product: { id: string; name: string }; quantity: number }>,
      groups: groups as Array<{ name: string; products: Array<{ id: string; name: string }> }>,
    };
  });

  // Lo incluido y las opciones deben ser productos normales: uno que ya existía puede ser combo.
  const itemIds = [
    ...new Set(
      resolved.flatMap((combo) => [
        ...combo.items.map((item) => item.product.id),
        ...combo.groups.flatMap((group) => group.products.map((choice) => choice.id)),
      ]),
    ),
  ];
  const regular = new Set(
    (
      await transaction.product.findMany({
        where: { id: { in: itemIds }, businessId, type: ProductType.PRODUCT },
        select: { id: true },
      })
    ).map((product) => product.id),
  );

  const rows: Prisma.ComboIncludedProductCreateManyInput[] = [];
  const results: MenuImportResult['combos'] = [];
  for (const combo of resolved) {
    const ids = [
      ...combo.items.map((item) => item.product.id),
      ...combo.groups.flatMap((group) => group.products.map((choice) => choice.id)),
    ];
    // Dos posiciones con el mismo nombre apuntan al mismo producto: no puede repetirse, ni ser
    // incluido y opción a la vez.
    if (
      ids.some((id) => !regular.has(id) || id === combo.product.id) ||
      new Set(ids).size !== ids.length
    )
      throw new MenuImportComboInvalidError(combo.comboIndex);
    const products = combo.items.map((item) =>
      item.quantity > 1 ? `${item.quantity}× ${item.product.name}` : item.product.name,
    );
    const options = combo.groups.map(
      (group) => `${group.name}: ${group.products.map((choice) => choice.name).join(' o ')}`,
    );
    if (!combo.created) {
      results.push({ name: combo.product.name, status: 'existing', products, options });
      continue;
    }
    for (const [sortOrder, group] of combo.groups.entries()) {
      await transaction.comboOptionGroup.create({
        data: {
          businessId,
          comboProductId: combo.product.id,
          name: group.name,
          minSelections: 1,
          maxSelections: 1,
          sortOrder,
          products: {
            create: group.products.map((choice, choiceOrder) => ({
              productId: choice.id,
              sortOrder: choiceOrder,
            })),
          },
        },
      });
    }
    combo.items.forEach((item, sortOrder) =>
      rows.push({
        businessId,
        comboProductId: combo.product.id,
        productId: item.product.id,
        quantity: item.quantity,
        sortOrder,
      }),
    );
    results.push({ name: combo.product.name, status: 'created', products, options });
  }
  if (rows.length > 0) await transaction.comboIncludedProduct.createMany({ data: rows });
  return results;
}

function optionData(option: ImportExtraGroupInput['options'][number]) {
  return {
    name: option.name,
    price: option.price,
    minSelections: option.minSelections,
    maxSelections: option.maxSelections,
    isAvailable: true,
  };
}

/** "Base de Tacos", o "Base de Tacos 2" si ese nombre ya lo usa otra receta base. */
function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(comparisonKey(name))) return name;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${name.slice(0, 60 - String(suffix).length - 1)} ${suffix}`;
    if (!taken.has(comparisonKey(candidate))) return candidate;
  }
}

/** Errores de Postgres causados por los datos enviados (largo, rango, restricciones). */
const DATA_ERROR_CODES = new Set(['P2000', 'P2002', 'P2003', 'P2011', 'P2020']);

/**
 * Ejecuta una escritura de la categoría `categoryIndex`. Si la base de datos rechaza esos datos,
 * el cliente recibe solo en qué categoría fue; el detalle se queda en el log del servidor. Los
 * demás errores (conexión, tiempo agotado) siguen como error general.
 */
async function forCategory<T>(categoryIndex: number, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && DATA_ERROR_CODES.has(error.code)) {
      console.error('[menu-import] category rejected by the database', {
        categoryIndex,
        code: error.code,
        meta: error.meta,
      });
      throw new MenuImportCategoryRejectedError(categoryIndex);
    }
    throw error;
  }
}
