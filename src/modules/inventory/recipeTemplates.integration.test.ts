/**
 * Recetas globales contra PostgreSQL real: se crean, se ligan a productos (desde la receta y
 * desde el producto), descuentan stock al vender, permiten "Sin …" y, al editarlas, cambian
 * en todos sus productos.
 *
 *   INVENTORY_INTEGRATION_DATABASE_URL=postgresql://... npx vitest run recipeTemplates.integration
 * Se omite sin la variable. Crea sus propios datos con nombres únicos.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaOrderRepository } from '@/modules/orders/infrastructure/persistence/PrismaOrderRepository.js';
import { InventoryService } from './application/services/InventoryService.js';
import { PrismaInventoryRepository } from './infrastructure/persistence/PrismaInventoryRepository.js';

const url = process.env.INVENTORY_INTEGRATION_DATABASE_URL;

describe.skipIf(!url)('recetas globales (PostgreSQL)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url ?? '' } } });
  const orders = new PrismaOrderRepository(prisma);
  const inventory = new InventoryService(new PrismaInventoryRepository(prisma), {
    publish: () => undefined,
  });
  const suffix = `rt${Date.now().toString(36)}`;
  const ids = {} as Record<string, string>;
  const stockOf = async (id: string) =>
    (await prisma.ingredient.findUniqueOrThrow({ where: { id } })).stock.toNumber();
  const sell = async (productId: string, quantity: number, removedIngredientIds?: string[]) => {
    const order = await orders.createForRestaurant(ids.user!, ids.business!, {
      customer: { name: 'Ana', phone: null },
      items: [{ productId, quantity, optionIds: [], removedIngredientIds }],
    });
    const orderId = order.toJSON().id;
    await orders.updateStatus(ids.user!, orderId, 'PREPARING');
    await orders.updateStatus(ids.user!, orderId, 'READY');
  };

  beforeAll(async () => {
    const business = await prisma.business.create({
      data: { name: `Negocio ${suffix}`, slug: `negocio-${suffix}` },
    });
    ids.business = business.id;
    ids.user = (
      await prisma.user.create({
        data: {
          id: `user-${suffix}`,
          name: 'Owner',
          email: `owner-${suffix}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          businessId: business.id,
        },
      })
    ).id;
    const menu = await prisma.menu.create({ data: { businessId: business.id, name: 'Menú' } });
    const category = await prisma.category.create({
      data: { businessId: business.id, menuId: menu.id, name: 'Gorditas' },
    });
    const product = (name: string) =>
      prisma.product.create({
        data: { businessId: business.id, categoryId: category.id, name, price: 40 },
      });
    ids.chicharron = (await product('Gordita de chicharrón')).id;
    ids.queso = (await product('Gordita de queso')).id;
    const make = async (name: string, stock: number) =>
      (
        await inventory.createIngredient(ids.user!, ids.business!, {
          name,
          unit: 'G',
          initialStock: stock,
        })
      ).id;
    ids.masa = await make('Masa', 10_000);
    ids.manteca = await make('Manteca', 1_000);
    ids.quesoIng = await make('Queso', 1_000);
    ids.chicharronIng = await make('Chicharrón', 1_000);
  });

  afterAll(async () => {
    if (ids.business) {
      await prisma.order.deleteMany({ where: { businessId: ids.business } });
      await prisma.business.delete({ where: { id: ids.business } });
    }
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  });

  it('crea la receta global y la asigna a productos desde la receta', async () => {
    const template = await inventory.createRecipeTemplate(ids.user!, ids.business!, {
      name: 'Base gordita',
      lines: [
        { ingredientId: ids.masa!, quantity: 80 },
        { ingredientId: ids.manteca!, quantity: 5 },
      ],
      productIds: [ids.chicharron!],
    });
    ids.template = template.id;
    expect(template).toMatchObject({ name: 'Base gordita', productIds: [ids.chicharron] });
    expect(template.lines.map((line) => line.ingredientName)).toEqual(['Manteca', 'Masa']);

    // Mismo nombre con otras mayúsculas: no se duplica.
    await expect(
      inventory.createRecipeTemplate(ids.user!, ids.business!, { name: 'base GORDITA', lines: [] }),
    ).rejects.toMatchObject({ code: 'RECIPE_TEMPLATE_ALREADY_EXISTS' });
  });

  it('desde el producto se liga junto con su receta propia', async () => {
    await inventory.setRecipe(
      ids.user!,
      ids.business!,
      { kind: 'product', id: ids.queso! },
      [{ ingredientId: ids.quesoIng!, quantity: 30 }],
      [ids.template!],
    );
    const linked = await inventory.listProductTemplates(ids.user!, ids.business!, ids.queso!);
    expect(linked.map((template) => template.name)).toEqual(['Base gordita']);
    const template = (await inventory.listRecipeTemplates(ids.user!, ids.business!))[0]!;
    expect(template.productIds.sort()).toEqual([ids.chicharron, ids.queso].sort());

    // Sin templateIds, guardar la receta propia no toca las ligas.
    await inventory.setRecipe(ids.user!, ids.business!, { kind: 'product', id: ids.queso! }, [
      { ingredientId: ids.quesoIng!, quantity: 30 },
    ]);
    expect(await inventory.listProductTemplates(ids.user!, ids.business!, ids.queso!)).toHaveLength(
      1,
    );
  });

  it('al vender descuenta la receta global más la propia', async () => {
    await sell(ids.queso!, 2);
    expect(await stockOf(ids.masa!)).toBe(10_000 - 160);
    expect(await stockOf(ids.manteca!)).toBe(1_000 - 10);
    expect(await stockOf(ids.quesoIng!)).toBe(1_000 - 60);
  });

  it('"Sin manteca" vale aunque la manteca venga de la receta global', async () => {
    await sell(ids.chicharron!, 1, [ids.manteca!]);
    expect(await stockOf(ids.masa!)).toBe(10_000 - 240);
    expect(await stockOf(ids.manteca!)).toBe(1_000 - 10);
  });

  it('editar la receta global cambia lo que gastan todos sus productos', async () => {
    await inventory.updateRecipeTemplate(ids.user!, ids.business!, ids.template!, {
      lines: [
        { ingredientId: ids.masa!, quantity: 100 },
        { ingredientId: ids.manteca!, quantity: 5 },
      ],
    });
    await sell(ids.chicharron!, 1);
    expect(await stockOf(ids.masa!)).toBe(10_000 - 340);
  });

  it('quitarle productos o borrarla deja de descontar sus ingredientes', async () => {
    await inventory.updateRecipeTemplate(ids.user!, ids.business!, ids.template!, {
      productIds: [ids.queso!],
    });
    expect(await inventory.listProductTemplates(ids.user!, ids.business!, ids.chicharron!)).toEqual(
      [],
    );

    await inventory.deleteRecipeTemplate(ids.user!, ids.business!, ids.template!);
    expect(await inventory.listRecipeTemplates(ids.user!, ids.business!)).toEqual([]);
    await sell(ids.queso!, 1);
    expect(await stockOf(ids.masa!)).toBe(10_000 - 340);
    expect(await stockOf(ids.quesoIng!)).toBe(1_000 - 90);
  });

  it('rechaza productos o recetas de otro negocio', async () => {
    await expect(
      inventory.createRecipeTemplate(ids.user!, ids.business!, {
        name: 'Ajena',
        lines: [],
        productIds: ['producto-de-otro'],
      }),
    ).rejects.toMatchObject({ code: 'RECIPE_TEMPLATE_PRODUCT_INVALID' });
    await expect(
      inventory.setRecipe(
        ids.user!,
        ids.business!,
        { kind: 'product', id: ids.queso! },
        [],
        ['receta-de-otro'],
      ),
    ).rejects.toMatchObject({ code: 'RECIPE_TEMPLATE_NOT_FOUND' });
  });
});
