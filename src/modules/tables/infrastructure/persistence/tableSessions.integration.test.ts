import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaOrderRepository } from '@/modules/orders/infrastructure/persistence/PrismaOrderRepository.js';
import { generateTableQrToken } from '../../domain/tableRules.js';
import { TABLE_ORDER_LIMITS } from '../../domain/tableOrderLimits.js';
import { tableDayRange } from '../../domain/tableDay.js';
import {
  CancelDinerOrder,
  CloseTableSession,
  CreateDinerOrder,
  ListPastTableSessions,
  OpenTableSession,
  StartDinerSession,
  TableSettingsUseCase,
  VerifyTableSession,
} from '../../application/useCases/tableServiceUseCases.js';
import { ArchiveTable } from '../../application/useCases/tableUseCases.js';
import {
  GetDinerStatus,
  StaffMoveTable,
} from '../../application/useCases/tableActivityUseCases.js';
import { PrismaTableActivityRepository } from './PrismaTableActivityRepository.js';
import { PrismaTableRepository } from './PrismaTableRepository.js';
import { PrismaTableServiceRepository } from './PrismaTableServiceRepository.js';

// Cuentas de mesa, pedidos por QR y aprobación contra PostgreSQL real (bloqueos, índice único
// parcial de una cuenta abierta por mesa, transacciones). Solo con:
//   RUN_TABLES_DATABASE_INTEGRATION=true TABLES_TEST_DATABASE_URL=postgresql://…/<base local o de pruebas>
function isDedicatedTestDatabase(connectionString: string | undefined): boolean {
  if (!connectionString) return false;
  try {
    const url = new URL(connectionString);
    const name = url.pathname.replace(/^\//, '');
    return (
      ['localhost', '127.0.0.1'].includes(url.hostname) ||
      /(^|[-_])(test|testing|e2e|scratch)([-_]|$)/i.test(name)
    );
  } catch {
    return false;
  }
}

const databaseUrl = process.env.TABLES_TEST_DATABASE_URL;
const enabled =
  process.env.RUN_TABLES_DATABASE_INTEGRATION === 'true' && isDedicatedTestDatabase(databaseUrl);
const describeDatabase = enabled ? describe : describe.skip;

describeDatabase('Cuentas de mesa y pedidos por QR · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  let orders: PrismaOrderRepository;
  let tables: PrismaTableRepository;
  let service: PrismaTableServiceRepository;
  const run = randomUUID().slice(0, 8);
  const ownerUserId = `tables-it-owner-${run}`;
  const otherOwnerUserId = `tables-it-other-owner-${run}`;
  const businessId = `tables-it-sessions-${run}`;
  const otherBusinessId = `tables-it-sessions-other-${run}`;
  let productId = '';
  let tableNumber = 0;

  async function newTable() {
    tableNumber += 1;
    const [table] = await tables.create(businessId, [
      { number: tableNumber, capacity: 4, qrToken: generateTableQrToken() },
    ]);
    return table!;
  }

  async function dinerFor(qrToken: string, existing?: string) {
    return (await new StartDinerSession(service).execute(qrToken, existing)).dinerToken;
  }

  function qrOrder(qrToken: string, dinerToken: string, quantity = 1, key?: string) {
    return new CreateDinerOrder(service, orders).execute(
      qrToken,
      dinerToken,
      { items: [{ productId, quantity }] },
      key,
    );
  }

  async function sessionOf(tableId: string) {
    return (await service.findWithSession(businessId, tableId))!.session;
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    orders = new PrismaOrderRepository(prisma);
    tables = new PrismaTableRepository(prisma);
    service = new PrismaTableServiceRepository(prisma);
    const now = new Date();
    await prisma.business.createMany({
      data: [
        { id: businessId, name: 'Mesas IT', slug: `tables-it-sessions-${run}` },
        { id: otherBusinessId, name: 'Otro IT', slug: `tables-it-sessions-other-${run}` },
      ],
    });
    for (const [id, business] of [
      [ownerUserId, businessId],
      [otherOwnerUserId, otherBusinessId],
    ] as const) {
      await prisma.user.create({
        data: {
          id,
          name: 'Dueño IT',
          email: `${id}@pedilo.test`,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          businessId: business,
        },
      });
    }
    const menu = await prisma.menu.create({ data: { businessId, name: 'Menú IT' } });
    const category = await prisma.category.create({
      data: { businessId, menuId: menu.id, name: 'Categoría IT' },
    });
    productId = (
      await prisma.product.create({
        data: { businessId, categoryId: category.id, name: 'Tacos IT', price: 100 },
      })
    ).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.order.deleteMany({ where: { businessId: { in: [businessId, otherBusinessId] } } });
    await prisma.business.deleteMany({ where: { id: { in: [businessId, otherBusinessId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, otherOwnerUserId] } } });
    await prisma.$disconnect();
  });

  it('el pedido por QR nace pendiente, sin cliente, y abre la cuenta de la mesa', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const order = (await qrOrder(table.qrToken, diner, 2)).toJSON();

    expect(order).toMatchObject({
      status: 'PENDING_APPROVAL',
      customerId: null,
      customerName: null,
      customerPhone: null,
      fulfillmentType: 'DINE_IN',
      total: 200,
      table: { id: table.id, number: table.number },
    });
    const session = await sessionOf(table.id);
    expect(session).toMatchObject({
      pendingApprovalCount: 1,
      acceptedCount: 0,
      acceptedTotal: 0,
    });
    expect(order.tableSessionId).toBe(session!.id);
  });

  it('solo los pedidos aceptados suman a la cuenta; rechazados y pendientes no', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const first = (await qrOrder(table.qrToken, diner, 1)).toJSON();
    const second = (await qrOrder(table.qrToken, diner, 3)).toJSON();
    await qrOrder(table.qrToken, diner, 5);

    const approved = await orders.approve(ownerUserId, first.id);
    expect(approved).toMatchObject({ status: 'PENDING' });
    const rejected = await orders.reject(ownerUserId, second.id, 'Ya no hay tacos');
    expect(rejected).toMatchObject({ status: 'REJECTED' });

    expect(await sessionOf(table.id)).toMatchObject({
      pendingApprovalCount: 1,
      acceptedCount: 1,
      acceptedTotal: 100,
      inKitchenCount: 1,
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: second.id } });
    expect(row).toMatchObject({ rejectedReason: 'Ya no hay tacos', rejectedByUserId: ownerUserId });
    const accepted = await prisma.order.findUniqueOrThrow({ where: { id: first.id } });
    expect(accepted.approvedByUserId).toBe(ownerUserId);
    expect(accepted.approvedAt).toBeInstanceOf(Date);

    // El comensal ve el estado y el motivo de sus propios pedidos.
    const { orders: mine } = await new GetDinerStatus(
      service,
      new PrismaTableActivityRepository(prisma),
    ).execute(table.qrToken, diner);
    expect(mine.find((order) => order.id === second.id)).toMatchObject({
      status: 'REJECTED',
      rejectedReason: 'Ya no hay tacos',
    });
  });

  it('aceptar o rechazar dos veces el mismo pedido falla (gana solo una decisión)', async () => {
    const table = await newTable();
    const order = (await qrOrder(table.qrToken, await dinerFor(table.qrToken))).toJSON();
    const results = await Promise.allSettled([
      orders.approve(ownerUserId, order.id),
      orders.reject(ownerUserId, order.id, null),
      orders.approve(ownerUserId, order.id),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results.filter((entry) => entry.status === 'rejected')) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({
        code: 'ORDER_INVALID_STATUS_TRANSITION',
      });
    }
    // El endpoint general de estado no puede saltarse la aprobación.
    const pending = (await qrOrder(table.qrToken, await dinerFor(table.qrToken))).toJSON();
    await expect(orders.updateStatus(ownerUserId, pending.id, 'PREPARING')).rejects.toMatchObject({
      code: 'ORDER_INVALID_STATUS_TRANSITION',
    });
  });

  it('otro restaurante no puede aceptar ni rechazar los pedidos de esta mesa', async () => {
    const table = await newTable();
    const order = (await qrOrder(table.qrToken, await dinerFor(table.qrToken))).toJSON();
    expect(await orders.approve(otherOwnerUserId, order.id)).toBeNull();
    expect(await orders.reject(otherOwnerUserId, order.id, null)).toBeNull();
    expect(await service.findWithSession(otherBusinessId, table.id)).toBeNull();
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.status).toBe('PENDING_APPROVAL');
  });

  it('el pedido del mesero para una mesa entra ya aceptado a la cuenta', async () => {
    const table = await newTable();
    const order = (
      await orders.createForRestaurant(ownerUserId, businessId, {
        customer: { name: null, phone: null },
        items: [{ productId, quantity: 2 }],
        tableId: table.id,
      })
    ).toJSON();
    expect(order).toMatchObject({
      status: 'PENDING',
      source: 'RESTAURANT',
      table: { id: table.id },
    });
    expect(await sessionOf(table.id)).toMatchObject({ acceptedCount: 1, acceptedTotal: 200 });
  });

  it('CARRERA: pedidos simultáneos en una mesa libre abren una sola cuenta', async () => {
    const table = await newTable();
    const diners = await Promise.all(Array.from({ length: 6 }, () => dinerFor(table.qrToken)));
    const created = await Promise.all(diners.map((diner) => qrOrder(table.qrToken, diner)));
    const sessionIds = new Set(created.map((order) => order.toJSON().tableSessionId));
    expect(sessionIds.size).toBe(1);
    expect(await prisma.tableSession.count({ where: { tableId: table.id, status: 'OPEN' } })).toBe(
      1,
    );
  });

  it('la misma llave de idempotencia del comensal crea un solo pedido', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const key = `idem-${randomUUID()}`;
    const [a, b] = await Promise.all([
      qrOrder(table.qrToken, diner, 1, key),
      qrOrder(table.qrToken, diner, 1, key),
    ]);
    expect(a.toJSON().id).toBe(b.toJSON().id);
    expect(await prisma.order.count({ where: { tableId: table.id } })).toBe(1);
  });

  it('cerrar la cuenta exige resolver pendientes y cocina; después la mesa queda libre', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const order = (await qrOrder(table.qrToken, diner)).toJSON();
    const close = new CloseTableSession(tables, service);

    await expect(close.execute(ownerUserId, table.id)).rejects.toMatchObject({
      code: 'TABLE_SESSION_HAS_ACTIVE_ORDERS',
      details: { pendingApproval: 1, inKitchen: 0 },
    });
    await orders.approve(ownerUserId, order.id);
    await expect(close.execute(ownerUserId, table.id)).rejects.toMatchObject({
      details: { pendingApproval: 0, inKitchen: 1 },
    });
    // No se puede eliminar la mesa con la cuenta abierta.
    await expect(new ArchiveTable(tables).execute(ownerUserId, table.id)).rejects.toMatchObject({
      code: 'TABLE_HAS_OPEN_SESSION',
    });

    await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, order.id, 'READY');
    await close.execute(ownerUserId, table.id);
    expect(await sessionOf(table.id)).toBeNull();

    // La sesión del comensal de la cuenta cerrada ya no sirve para pedir…
    await expect(qrOrder(table.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_SESSION_INVALID',
    });
    // …pero al volver a abrir la página obtiene una nueva y abre una cuenta nueva.
    const fresh = await dinerFor(table.qrToken, diner);
    expect(fresh).not.toBe(diner);
    const next = (await qrOrder(table.qrToken, fresh)).toJSON();
    expect(next.tableSessionId).not.toBe(order.tableSessionId);
    await expect(close.execute(ownerUserId, table.id)).rejects.toMatchObject({
      code: 'TABLE_SESSION_HAS_ACTIVE_ORDERS',
    });
  });

  it('el mesero quita un pedido de la cuenta (aun "Listo"): deja de sumar y queda quién y por qué', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const served = (await qrOrder(table.qrToken, diner, 2)).toJSON();
    const kept = (await qrOrder(table.qrToken, diner, 1)).toJSON();
    await orders.approve(ownerUserId, served.id);
    await orders.approve(ownerUserId, kept.id);
    await orders.updateStatus(ownerUserId, served.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, served.id, 'READY');
    expect(await sessionOf(table.id)).toMatchObject({ acceptedCount: 2, acceptedTotal: 300 });

    // Otro restaurante no puede tocarlo.
    expect(
      await orders.updateStatus(otherOwnerUserId, served.id, 'CANCELLED', undefined, {
        cancelReason: 'x',
      }),
    ).toBeNull();

    const cancelled = await orders.updateStatus(ownerUserId, served.id, 'CANCELLED', undefined, {
      cancelReason: 'Se equivocaron de platillo',
    });
    expect(cancelled).toMatchObject({ status: 'CANCELLED' });
    expect(await sessionOf(table.id)).toMatchObject({
      acceptedCount: 1,
      acceptedTotal: 100,
      inKitchenCount: 1,
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: served.id } });
    expect(row).toMatchObject({
      cancelledByUserId: ownerUserId,
      cancelledReason: 'Se equivocaron de platillo',
    });
    expect(row.cancelledAt).toBeInstanceOf(Date);

    // Cancelar un pedido en cocina sin motivo también sirve; ya cancelado no se repite.
    await orders.updateStatus(ownerUserId, kept.id, 'CANCELLED');
    await expect(orders.updateStatus(ownerUserId, kept.id, 'CANCELLED')).rejects.toMatchObject({
      code: 'ORDER_INVALID_STATUS_TRANSITION',
    });
    expect(await sessionOf(table.id)).toMatchObject({ acceptedCount: 0, acceptedTotal: 0 });

    // El comensal ve que lo quitó el restaurante y el motivo.
    const { orders: mine } = await new GetDinerStatus(
      service,
      new PrismaTableActivityRepository(prisma),
    ).execute(table.qrToken, diner);
    expect(mine.find((order) => order.id === served.id)).toMatchObject({
      status: 'CANCELLED',
      cancelledByStaff: true,
      cancelledReason: 'Se equivocaron de platillo',
    });

    // Sin pedidos activos, la cuenta se puede cerrar.
    await new CloseTableSession(tables, service).execute(ownerUserId, table.id);
    expect(await sessionOf(table.id)).toBeNull();
  });

  it('con la cuenta cerrada (ya cobrada) un pedido "Listo" ya no se puede cancelar', async () => {
    const table = await newTable();
    const order = (
      await orders.createForRestaurant(ownerUserId, businessId, {
        customer: { name: null, phone: null },
        items: [{ productId, quantity: 1 }],
        tableId: table.id,
      })
    ).toJSON();
    await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, order.id, 'READY');
    await new CloseTableSession(tables, service).execute(ownerUserId, table.id);

    await expect(orders.updateStatus(ownerUserId, order.id, 'CANCELLED')).rejects.toMatchObject({
      code: 'ORDER_TABLE_SESSION_CLOSED',
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row).toMatchObject({ status: 'READY', cancelledAt: null });
  });

  it('CARRERA: cancelar un pedido "Listo" mientras se cierra la cuenta: o se cancela antes o falla', async () => {
    const table = await newTable();
    const order = (
      await orders.createForRestaurant(ownerUserId, businessId, {
        customer: { name: null, phone: null },
        items: [{ productId, quantity: 1 }],
        tableId: table.id,
      })
    ).toJSON();
    await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, order.id, 'READY');
    const [cancel, close] = await Promise.allSettled([
      orders.updateStatus(ownerUserId, order.id, 'CANCELLED'),
      new CloseTableSession(tables, service).execute(ownerUserId, table.id),
    ]);
    expect(close.status).toBe('fulfilled');
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    if (cancel.status === 'fulfilled') {
      expect(row.status).toBe('CANCELLED');
    } else {
      expect(cancel.reason).toMatchObject({ code: 'ORDER_TABLE_SESSION_CLOSED' });
      expect(row.status).toBe('READY');
    }
  });

  it('fuera de una mesa, "Listo" sigue sin poder cancelarse (comanda normal)', async () => {
    const order = (
      await orders.createForRestaurant(ownerUserId, businessId, {
        customer: { name: null, phone: null },
        items: [{ productId, quantity: 1 }],
      })
    ).toJSON();
    await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, order.id, 'READY');
    await expect(orders.updateStatus(ownerUserId, order.id, 'CANCELLED')).rejects.toMatchObject({
      code: 'ORDER_INVALID_STATUS_TRANSITION',
    });
  });

  it('comanda agrupada: una tarjeta por cuenta con todas sus rondas; pedidos sueltos aparte', async () => {
    // Negocio aparte para que el conteo no dependa de los demás tests.
    const groupedBusinessId = `tables-it-grouped-${run}`;
    const groupedOwnerId = `tables-it-grouped-owner-${run}`;
    const now = new Date();
    await prisma.business.create({
      data: { id: groupedBusinessId, name: 'Comanda IT', slug: groupedBusinessId },
    });
    await prisma.user.create({
      data: {
        id: groupedOwnerId,
        name: 'Dueño IT',
        email: `${groupedOwnerId}@pedilo.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        businessId: groupedBusinessId,
      },
    });
    const menu = await prisma.menu.create({ data: { businessId: groupedBusinessId, name: 'M' } });
    const category = await prisma.category.create({
      data: { businessId: groupedBusinessId, menuId: menu.id, name: 'C' },
    });
    const product = await prisma.product.create({
      data: { businessId: groupedBusinessId, categoryId: category.id, name: 'Tacos', price: 100 },
    });
    const [tableA, tableB] = await tables.create(groupedBusinessId, [
      { number: 1, capacity: 4, qrToken: generateTableQrToken() },
      { number: 2, capacity: 4, qrToken: generateTableQrToken() },
    ]);
    const restaurantOrder = async (tableId?: string) =>
      (
        await orders.createForRestaurant(groupedOwnerId, groupedBusinessId, {
          customer: { name: null, phone: null },
          items: [{ productId: product.id, quantity: 1 }],
          ...(tableId ? { tableId } : {}),
        })
      ).toJSON();

    try {
      const a1 = await restaurantOrder(tableA!.id);
      const loose = await restaurantOrder();
      const b1 = await restaurantOrder(tableB!.id);
      const a2 = await restaurantOrder(tableA!.id);
      const a3 = await restaurantOrder(tableA!.id);
      await orders.updateStatus(groupedOwnerId, a1.id, 'PREPARING');
      await orders.updateStatus(groupedOwnerId, a1.id, 'READY');

      const base = { businessId: groupedBusinessId, page: 1, limit: 10 };
      const all = await orders.list(groupedOwnerId, { ...base, groupTables: true });
      // 5 pedidos = 2 cuentas + 1 suelto.
      expect(all.total).toBe(3);
      expect(all.orders).toHaveLength(5);
      expect(all.entries!.map((entry) => entry.type)).toEqual(['table', 'table', 'order']);
      // Más reciente primero: mesa 1 (su ronda a3 es la última), mesa 2 y el pedido suelto.
      const first = all.entries![0]!;
      expect(first).toMatchObject({
        type: 'table',
        session: { tableNumber: 1, open: true },
        orderIds: [a1.id, a2.id, a3.id],
      });
      expect(all.entries![1]).toMatchObject({
        type: 'table',
        session: { tableNumber: 2 },
        orderIds: [b1.id],
      });
      expect(all.entries![2]).toEqual({ type: 'order', orderId: loose.id });

      // Por estado: la cuenta aparece si UNA ronda coincide, pero trae todas sus rondas.
      const preparing = await orders.list(groupedOwnerId, {
        ...base,
        status: 'PREPARING',
        groupTables: true,
      });
      expect(preparing.total).toBe(0);
      const ready = await orders.list(groupedOwnerId, {
        ...base,
        status: 'READY',
        groupTables: true,
      });
      expect(ready.total).toBe(1);
      expect(ready.entries![0]).toMatchObject({ orderIds: [a1.id, a2.id, a3.id] });
      const pending = await orders.list(groupedOwnerId, {
        ...base,
        status: 'PENDING',
        groupTables: true,
      });
      expect(pending.total).toBe(3); // cuenta 1 (a2, a3), suelto y cuenta 2.

      // Paginación por tarjetas, sin partir una cuenta entre páginas.
      const page1 = await orders.list(groupedOwnerId, { ...base, limit: 2, groupTables: true });
      const page2 = await orders.list(groupedOwnerId, {
        ...base,
        limit: 2,
        page: 2,
        groupTables: true,
      });
      expect(page1.total).toBe(3);
      expect(page1.entries).toHaveLength(2);
      expect(page2.entries).toHaveLength(1);
      expect(page1.orders).toHaveLength(4);
      expect(page2.orders.map((order) => order.toJSON().id)).toEqual([loose.id]);

      // Cancelados y rechazados (historial) y la lista normal siguen yendo sueltos.
      await orders.updateStatus(groupedOwnerId, a2.id, 'CANCELLED');
      const cancelled = await orders.list(groupedOwnerId, {
        ...base,
        status: 'CANCELLED',
        groupTables: true,
      });
      expect(cancelled.entries).toBeUndefined();
      expect(cancelled.total).toBe(1);
      const flat = await orders.list(groupedOwnerId, base);
      expect(flat.entries).toBeUndefined();
      expect(flat.total).toBe(5);

      // Otro restaurante no ve nada de esto.
      await expect(
        orders.list(otherOwnerUserId, { ...base, groupTables: true }),
      ).rejects.toMatchObject({ code: 'ORDER_BUSINESS_ACCESS_DENIED' });
    } finally {
      await prisma.order.deleteMany({ where: { businessId: groupedBusinessId } });
      await prisma.business.deleteMany({ where: { id: groupedBusinessId } });
      await prisma.user.deleteMany({ where: { id: groupedOwnerId } });
    }
  });

  it('resumen del día: cuentas por hora de apertura, dinero solo de cuentas cerradas, en la hora del restaurante', async () => {
    const table = await newTable();
    const close = new CloseTableSession(tables, service);
    const day = tableDayRange('2026-03-10', 'America/Mazatlan', new Date('2026-03-12T00:00:00Z'))!;
    // Mazatlán es UTC-7: el 10 de marzo local va de 07:00Z del 10 a 07:00Z del 11.
    expect(day.start.toISOString()).toBe('2026-03-10T07:00:00.000Z');

    async function account(openAt: string, closeAt: string | null, orderCount: number) {
      await service.openSession(businessId, table.id, new Date(openAt), ownerUserId);
      for (let index = 0; index < orderCount; index += 1) {
        const order = (
          await orders.createForRestaurant(ownerUserId, businessId, {
            customer: { name: null, phone: null },
            items: [{ productId, quantity: 1 }],
            tableId: table.id,
          })
        ).toJSON();
        if (closeAt) {
          await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
          await orders.updateStatus(ownerUserId, order.id, 'READY');
        }
      }
      if (closeAt) await service.closeSession(businessId, table.id, ownerUserId, new Date(closeAt));
    }

    // 23:59 del 9 → es del día 9. 08:00–10:30 del 10 (2 pedidos). 23:30 del 10 → cierra 01:10 del 11.
    // 00:00 en punto del 11 → es del día 11 (abierta).
    await account('2026-03-10T06:59:00Z', '2026-03-10T07:30:00Z', 1);
    await account('2026-03-10T15:00:00Z', '2026-03-10T17:30:00Z', 2);
    await account('2026-03-11T06:30:00Z', '2026-03-11T08:10:00Z', 1);
    await account('2026-03-11T07:00:00Z', null, 1);

    const tenth = (await service.daySummary(businessId, table.id, day))!;
    expect(tenth.accountsCount).toBe(2);
    expect(tenth.accounts.map((entry) => entry.openedAt.toISOString())).toEqual([
      '2026-03-10T15:00:00.000Z',
      '2026-03-11T06:30:00.000Z',
    ]);
    expect(tenth.accounts[0]).toMatchObject({
      open: false,
      acceptedCount: 2,
      acceptedTotal: 200,
      closedByName: 'Dueño IT',
    });
    expect(tenth.accounts[0]!.closedAt!.toISOString()).toBe('2026-03-10T17:30:00.000Z');
    // La que abrió 23:30 y cerró 01:10 del día siguiente cuenta en el día 10.
    expect(tenth.accounts[1]!.closedAt!.toISOString()).toBe('2026-03-11T08:10:00.000Z');
    expect(tenth.revenue).toBe(300);
    expect(tenth.openTotal).toBe(0);

    const eleventh = (await service.daySummary(
      businessId,
      table.id,
      tableDayRange('2026-03-11', 'America/Mazatlan', new Date('2026-03-12T00:00:00Z'))!,
    ))!;
    expect(eleventh.accountsCount).toBe(1);
    expect(eleventh.accounts[0]).toMatchObject({ open: true, closedAt: null, acceptedTotal: 100 });
    // Lo que lleva una cuenta abierta no es dinero cobrado todavía.
    expect(eleventh.revenue).toBe(0);
    expect(eleventh.openTotal).toBe(100);

    const ninth = (await service.daySummary(
      businessId,
      table.id,
      tableDayRange('2026-03-09', 'America/Mazatlan', new Date('2026-03-12T00:00:00Z'))!,
    ))!;
    expect(ninth.accountsCount).toBe(1);
    expect(ninth.revenue).toBe(100);

    // Tarjeta de la cuadrícula: lo mismo para "hoy" (reloj fijo en el día 10).
    const clocked = new PrismaTableServiceRepository(
      prisma,
      () => new Date('2026-03-10T20:00:00Z'),
    );
    const listed = (await clocked.listWithSessions(businessId)).find(
      (entry) => entry.id === table.id,
    )!;
    expect(listed.today).toEqual({ accountsCount: 2, revenue: 300 });

    // Otro restaurante no ve esta mesa; un día sin cuentas devuelve ceros.
    expect(await service.daySummary(otherBusinessId, table.id, day)).toBeNull();
    const empty = (await service.daySummary(
      businessId,
      table.id,
      tableDayRange('2026-03-01', 'America/Mazatlan', new Date('2026-03-12T00:00:00Z'))!,
    ))!;
    expect(empty).toMatchObject({ accountsCount: 0, revenue: 0, openTotal: 0, accounts: [] });
    // Cerrar la cuenta abierta para que no estorbe a otras pruebas.
    const open = await service.findWithSession(businessId, table.id);
    if (open?.session) {
      const pending = await prisma.order.findMany({
        where: { tableSessionId: open.session.id },
        select: { id: true },
      });
      for (const order of pending) {
        await orders.updateStatus(ownerUserId, order.id, 'PREPARING');
        await orders.updateStatus(ownerUserId, order.id, 'READY');
      }
      await close.execute(ownerUserId, table.id);
    }
  });

  it('un comensal no puede usar su sesión en otra mesa ni con un QR regenerado viejo', async () => {
    const tableA = await newTable();
    const tableB = await newTable();
    const diner = await dinerFor(tableA.qrToken);
    await expect(qrOrder(tableB.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_SESSION_INVALID',
    });
    await prisma.diningTable.update({
      where: { id: tableA.id },
      data: { qrToken: generateTableQrToken() },
    });
    await expect(qrOrder(tableA.qrToken, diner)).rejects.toMatchObject({
      code: 'TABLE_NOT_FOUND',
    });
  });

  // ── Fase 3: máximo de pedidos pendientes y cancelación del comensal ─────────────────

  it('el comensal no pasa de 3 pedidos pendientes; aceptar, rechazar o cancelar libera lugar', async () => {
    expect(TABLE_ORDER_LIMITS.maxPendingPerDiner).toBe(3);
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const pending = [];
    for (let index = 0; index < 3; index += 1)
      pending.push((await qrOrder(table.qrToken, diner)).toJSON());
    await expect(qrOrder(table.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_PENDING_LIMIT',
      statusCode: 409,
      message: 'Tienes 3 pedidos esperando confirmación; espera a que el mesero los acepte.',
    });

    await orders.approve(ownerUserId, pending[0]!.id);
    await expect(qrOrder(table.qrToken, diner)).resolves.toBeTruthy();
    await expect(qrOrder(table.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_PENDING_LIMIT',
    });

    await orders.reject(ownerUserId, pending[1]!.id, null);
    await expect(qrOrder(table.qrToken, diner)).resolves.toBeTruthy();

    await new CancelDinerOrder(service, orders).execute(table.qrToken, diner, pending[2]!.id);
    await expect(qrOrder(table.qrToken, diner)).resolves.toBeTruthy();
    expect(
      await prisma.order.count({ where: { tableId: table.id, status: 'PENDING_APPROVAL' } }),
    ).toBe(3);
  });

  it('CARRERA: 6 envíos simultáneos del mismo comensal crean solo 3 pedidos', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => qrOrder(table.qrToken, diner)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
    for (const result of results.filter((entry) => entry.status === 'rejected'))
      expect((result as PromiseRejectedResult).reason).toMatchObject({
        code: 'DINER_PENDING_LIMIT',
      });
    expect(await prisma.order.count({ where: { tableId: table.id } })).toBe(3);
  });

  it('abrir sesiones nuevas no esquiva el límite: la mesa tiene su propio tope', async () => {
    const table = await newTable();
    const max = TABLE_ORDER_LIMITS.maxPendingPerTable;
    let created = 0;
    let blockedByTable = 0;
    // Cada "comensal nuevo" (otro navegador o datos borrados) pide hasta su propio máximo.
    for (let diner = 0; diner < Math.ceil(max / 3) + 1; diner += 1) {
      const token = await dinerFor(table.qrToken);
      for (let order = 0; order < 3; order += 1) {
        try {
          await qrOrder(table.qrToken, token);
          created += 1;
        } catch (error) {
          if ((error as { code?: string }).code === 'TABLE_PENDING_LIMIT') blockedByTable += 1;
        }
      }
    }
    expect(created).toBe(max);
    expect(blockedByTable).toBeGreaterThan(0);
  });

  it('el pedido del mesero no cuenta contra el límite del comensal', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    for (let index = 0; index < 3; index += 1) await qrOrder(table.qrToken, diner);
    await expect(
      orders.createForRestaurant(ownerUserId, businessId, {
        customer: { name: null, phone: null },
        items: [{ productId, quantity: 1 }],
        tableId: table.id,
      }),
    ).resolves.toBeTruthy();
  });

  it('un reintento con la misma llave en el límite devuelve el pedido ya creado', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    await qrOrder(table.qrToken, diner);
    await qrOrder(table.qrToken, diner);
    const key = `idem-limit-${randomUUID()}`;
    const first = (await qrOrder(table.qrToken, diner, 1, key)).toJSON();
    const retry = (await qrOrder(table.qrToken, diner, 1, key)).toJSON();
    expect(retry.id).toBe(first.id);
  });

  it('el comensal solo cancela SUS pedidos y solo mientras siguen pendientes', async () => {
    const table = await newTable();
    const mine = await dinerFor(table.qrToken);
    const other = await dinerFor(table.qrToken);
    const cancel = new CancelDinerOrder(service, orders);
    const order = (await qrOrder(table.qrToken, mine)).toJSON();

    await expect(cancel.execute(table.qrToken, other, order.id)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
      statusCode: 404,
    });
    await orders.approve(ownerUserId, order.id);
    await expect(cancel.execute(table.qrToken, mine, order.id)).rejects.toMatchObject({
      code: 'ORDER_NOT_CANCELLABLE',
      statusCode: 409,
    });

    const second = (await qrOrder(table.qrToken, mine)).toJSON();
    await cancel.execute(table.qrToken, mine, second.id);
    const row = await prisma.order.findUniqueOrThrow({
      where: { id: second.id },
      include: { statusHistory: true },
    });
    expect(row.status).toBe('CANCELLED');
    expect(row.statusHistory.map((entry) => entry.status)).toEqual([
      'PENDING_APPROVAL',
      'CANCELLED',
    ]);
    // Cancelado no suma a la cuenta ni bloquea cerrarla.
    expect(await sessionOf(table.id)).toMatchObject({
      acceptedTotal: 100,
      pendingApprovalCount: 0,
    });
  });

  it('al cerrar el restaurante, lo pendiente pasa a "Restaurante cerrado"; lo aceptado sigue', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const accepted = (await qrOrder(table.qrToken, diner)).toJSON();
    await orders.approve(ownerUserId, accepted.id);
    const pending = (await qrOrder(table.qrToken, diner)).toJSON();
    const other = await (async () => {
      const [otherTable] = await tables.create(otherBusinessId, [
        { number: 900, capacity: 4, qrToken: generateTableQrToken() },
      ]);
      const menu = await prisma.menu.create({ data: { businessId: otherBusinessId, name: 'M' } });
      const category = await prisma.category.create({
        data: { businessId: otherBusinessId, menuId: menu.id, name: 'C' },
      });
      const product = await prisma.product.create({
        data: { businessId: otherBusinessId, categoryId: category.id, name: 'P', price: 50 },
      });
      const otherDiner = await dinerFor(otherTable!.qrToken);
      return new CreateDinerOrder(service, orders).execute(otherTable!.qrToken, otherDiner, {
        items: [{ productId: product.id, quantity: 1 }],
      });
    })();

    const now = new Date();
    const updates = await orders.rejectPendingApprovals(businessId, 'Restaurante cerrado', now);
    expect(updates.map((update) => update.id)).toContain(pending.id);
    expect(await orders.businessesWithPendingApprovals()).not.toContain(businessId);
    expect(await orders.businessesWithPendingApprovals()).toContain(otherBusinessId);

    const row = await prisma.order.findUniqueOrThrow({
      where: { id: pending.id },
      include: { statusHistory: true },
    });
    expect(row).toMatchObject({ status: 'REJECTED', rejectedReason: 'Restaurante cerrado' });
    expect(row.rejectedByUserId).toBeNull();
    expect(row.statusHistory.map((entry) => entry.status)).toEqual([
      'PENDING_APPROVAL',
      'REJECTED',
    ]);
    // Lo aceptado (ya en la comanda) sigue su curso.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      'PENDING',
    );
    // Otro restaurante no se toca.
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: other.toJSON().id } })).status,
    ).toBe('PENDING_APPROVAL');
    // La cuenta sigue abierta con lo aceptado (nunca se cierra sola).
    expect(await sessionOf(table.id)).toMatchObject({
      pendingApprovalCount: 0,
      acceptedCount: 1,
      stale: false,
    });
    // Repetirlo no hace nada.
    expect(await orders.rejectPendingApprovals(businessId, 'Restaurante cerrado', now)).toEqual([]);
  });

  it('la sesión del comensal vence tras 3 h sin actividad; al volver obtiene una nueva', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    await qrOrder(table.qrToken, diner);
    const hash = (await prisma.dinerSession.findFirstOrThrow({
      where: { tableId: table.id },
      select: { tokenHash: true },
    }))!.tokenHash;
    // 2 h 59 min sin actividad: sigue sirviendo (y el uso renueva la vigencia).
    await prisma.dinerSession.update({
      where: { tokenHash: hash },
      data: { lastSeenAt: new Date(Date.now() - (3 * 60 - 1) * 60_000) },
    });
    await qrOrder(table.qrToken, diner);
    const touched = await prisma.dinerSession.findUniqueOrThrow({ where: { tokenHash: hash } });
    expect(Date.now() - touched.lastSeenAt.getTime()).toBeLessThan(60_000);
    // 3 h sin actividad: ya no sirve.
    await prisma.dinerSession.update({
      where: { tokenHash: hash },
      data: { lastSeenAt: new Date(Date.now() - 3 * 3_600_000) },
    });
    await expect(qrOrder(table.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_SESSION_INVALID',
    });
    expect(await dinerFor(table.qrToken, diner)).not.toBe(diner);
  });

  it('"Mesa libre: verificar": el QR abre la cuenta sin verificar; aceptar o verificar la quita', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const order = (await qrOrder(table.qrToken, diner)).toJSON();
    expect(await sessionOf(table.id)).toMatchObject({ needsVerification: true });
    await orders.approve(ownerUserId, order.id);
    expect(await sessionOf(table.id)).toMatchObject({ needsVerification: false });

    const other = await newTable();
    await qrOrder(other.qrToken, await dinerFor(other.qrToken));
    expect(await sessionOf(other.id)).toMatchObject({ needsVerification: true });
    await new VerifyTableSession(tables, service).execute(ownerUserId, other.id);
    expect(await sessionOf(other.id)).toMatchObject({ needsVerification: false });
    // Otro restaurante no puede verificar esta mesa.
    await expect(
      new VerifyTableSession(tables, service).execute(otherOwnerUserId, other.id),
    ).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });

    // La cuenta que abre el mesero nunca pide verificar.
    const staffTable = await newTable();
    await new OpenTableSession(tables, service).execute(ownerUserId, staffTable.id);
    expect(await sessionOf(staffTable.id)).toMatchObject({ needsVerification: false });
  });

  it('"El mesero debe activar la mesa": el QR no abre la cuenta hasta que el mesero la abre', async () => {
    const settings = new TableSettingsUseCase(tables, service);
    expect(await settings.get(ownerUserId)).toEqual({ activationRequired: false });
    await settings.update(ownerUserId, { activationRequired: true });
    try {
      const table = await newTable();
      const diner = await dinerFor(table.qrToken);
      await expect(qrOrder(table.qrToken, diner)).rejects.toMatchObject({
        code: 'TABLE_NOT_ACTIVE',
        statusCode: 409,
      });
      expect(await sessionOf(table.id)).toBeNull();
      await new OpenTableSession(tables, service).execute(ownerUserId, table.id);
      expect((await qrOrder(table.qrToken, diner)).toJSON().status).toBe('PENDING_APPROVAL');
      // Otro restaurante no se ve afectado.
      expect(await settings.get(otherOwnerUserId)).toEqual({ activationRequired: false });
    } finally {
      await settings.update(ownerUserId, { activationRequired: false });
    }
  });

  it('"Cuentas anteriores": cuentas cerradas por páginas, con total cobrado y quién cerró', async () => {
    const table = await newTable();
    const close = new CloseTableSession(tables, service);
    const history = new ListPastTableSessions(tables, service);

    // Cuenta 1: un pedido aceptado (listo) y uno rechazado.
    const diner = await dinerFor(table.qrToken);
    const accepted = (await qrOrder(table.qrToken, diner, 2)).toJSON();
    const rejected = (await qrOrder(table.qrToken, diner, 1)).toJSON();
    await orders.approve(ownerUserId, accepted.id);
    await orders.reject(ownerUserId, rejected.id, null);
    await orders.updateStatus(ownerUserId, accepted.id, 'PREPARING');
    await orders.updateStatus(ownerUserId, accepted.id, 'READY');
    await close.execute(ownerUserId, table.id);
    // Cuenta 2: el mesero la abre y la cierra sin pedidos.
    await new OpenTableSession(tables, service).execute(ownerUserId, table.id);
    await close.execute(ownerUserId, table.id);
    // Cuenta abierta: no aparece en el historial.
    await new OpenTableSession(tables, service).execute(ownerUserId, table.id);

    const first = await history.execute(ownerUserId, table.id, { limit: 1 });
    expect(first.sessions).toHaveLength(1);
    expect(first.sessions[0]).toMatchObject({ acceptedCount: 0, acceptedTotal: 0 });
    expect(first.nextCursor).toBe(first.sessions[0]!.id);
    const second = await history.execute(ownerUserId, table.id, {
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.sessions[0]).toMatchObject({
      id: accepted.tableSessionId,
      acceptedCount: 1,
      acceptedTotal: 200,
      discardedCount: 1,
      closedByName: 'Dueño IT',
      mergedIntoTableNumber: null,
      movedFromTableNumber: null,
    });
    expect(second.sessions[0]!.closedAt.getTime()).toBeGreaterThanOrEqual(
      second.sessions[0]!.openedAt.getTime(),
    );
    expect(second.nextCursor).toBeNull();

    // Otro restaurante no ve el historial de esta mesa.
    await expect(history.execute(otherOwnerUserId, table.id, { limit: 10 })).rejects.toMatchObject({
      code: 'TABLE_NOT_FOUND',
    });
  });

  it('"Cuentas anteriores" explica las cuentas unidas o movidas desde otra mesa', async () => {
    const events = { tablesUpdated: () => undefined };
    const move = new StaffMoveTable(tables, new PrismaTableActivityRepository(prisma), events);
    const history = new ListPastTableSessions(tables, service);
    const [origin, target, free] = [await newTable(), await newTable(), await newTable()];
    await new OpenTableSession(tables, service).execute(ownerUserId, origin.id);
    await new OpenTableSession(tables, service).execute(ownerUserId, target.id);

    // Unir: la cuenta de origen se cierra y sus pedidos pasan a la destino.
    await move.execute(ownerUserId, origin.id, {
      toTableId: target.id,
      mode: 'MERGE',
      orderIds: [],
      dinerSessionIds: [],
      partySize: 1,
      force: false,
      reason: null,
    });
    const merged = await history.execute(ownerUserId, origin.id, { limit: 10 });
    expect(merged.sessions[0]).toMatchObject({ mergedIntoTableNumber: target.number });

    // Toda la cuenta a una mesa libre: al cerrarla allá, dice de qué mesa llegó.
    await move.execute(ownerUserId, target.id, {
      toTableId: free.id,
      mode: 'FULL',
      orderIds: [],
      dinerSessionIds: [],
      partySize: 1,
      force: false,
      reason: null,
    });
    await new CloseTableSession(tables, service).execute(ownerUserId, free.id);
    const moved = await history.execute(ownerUserId, free.id, { limit: 10 });
    expect(moved.sessions[0]).toMatchObject({ movedFromTableNumber: target.number });
  });
});
