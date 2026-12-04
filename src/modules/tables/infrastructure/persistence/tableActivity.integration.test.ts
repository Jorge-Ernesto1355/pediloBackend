import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaOrderRepository } from '@/modules/orders/infrastructure/persistence/PrismaOrderRepository.js';
import { generateTableQrToken } from '../../domain/tableRules.js';
import { TABLE_CALL_LIMITS } from '../../domain/tableOrderLimits.js';
import type { TableEvents } from '../../application/ports/TableActivityRepository.js';
import {
  CloseTableSession,
  CreateDinerOrder,
  StartDinerSession,
} from '../../application/useCases/tableServiceUseCases.js';
import {
  AttendTableCall,
  CancelMoveRequest,
  DecideMoveRequest,
  GetDinerStatus,
  GetMoveOptions,
  GetTableAlerts,
  MoveDiner,
  RequestTableCall,
  StaffMoveTable,
  type StaffMoveInput,
} from '../../application/useCases/tableActivityUseCases.js';
import { PrismaTableActivityRepository } from './PrismaTableActivityRepository.js';
import { PrismaTableRepository } from './PrismaTableRepository.js';
import { PrismaTableServiceRepository } from './PrismaTableServiceRepository.js';

// Llamar al mesero y cambio de mesa contra PostgreSQL real (bloqueos, índices únicos
// parciales y transacciones). Solo con:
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

describeDatabase('Llamadas al mesero y cambio de mesa · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  let orders: PrismaOrderRepository;
  let tables: PrismaTableRepository;
  let service: PrismaTableServiceRepository;
  let activity: PrismaTableActivityRepository;
  const events: TableEvents & { calls: string[] } = {
    calls: [],
    tablesUpdated(_businessId, reason) {
      this.calls.push(reason);
    },
  };
  const run = randomUUID().slice(0, 8);
  const ownerUserId = `tables-act-owner-${run}`;
  const otherOwnerUserId = `tables-act-other-${run}`;
  const businessId = `tables-act-business-${run}`;
  const otherBusinessId = `tables-act-other-business-${run}`;
  let productId = '';
  let tableNumber = 0;

  async function newTable(capacity = 4) {
    tableNumber += 1;
    const [table] = await tables.create(businessId, [
      { number: tableNumber, capacity, qrToken: generateTableQrToken() },
    ]);
    return table!;
  }

  const dinerFor = async (qrToken: string, existing?: string) =>
    (await new StartDinerSession(service).execute(qrToken, existing)).dinerToken;

  const qrOrder = (qrToken: string, diner: string) =>
    new CreateDinerOrder(service, orders).execute(qrToken, diner, {
      items: [{ productId, quantity: 1 }],
    });

  const call = (qrToken: string, diner: string, type: 'WAITER' | 'BILL', now = new Date()) =>
    new RequestTableCall(service, activity, events, () => now).execute(qrToken, diner, type);

  const move = (qrToken: string, diner: string, number: number, partySize = 2) =>
    new MoveDiner(service, activity, events).execute(qrToken, diner, {
      tableNumber: number,
      partySize,
    });

  const decide = (requestId: string, approve: boolean, owner = ownerUserId) =>
    new DecideMoveRequest(tables, activity, events).execute(owner, requestId, approve);

  const openSessions = (tableId: string) =>
    prisma.tableSession.count({ where: { tableId, status: 'OPEN' } });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    orders = new PrismaOrderRepository(prisma);
    tables = new PrismaTableRepository(prisma);
    service = new PrismaTableServiceRepository(prisma);
    activity = new PrismaTableActivityRepository(prisma);
    const now = new Date();
    await prisma.business.createMany({
      data: [
        { id: businessId, name: 'Actividad IT', slug: `tables-act-${run}` },
        { id: otherBusinessId, name: 'Otro IT', slug: `tables-act-other-${run}` },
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

  // ── Llamar al mesero ────────────────────────────────────────────────────────────

  it('llamar dos veces no duplica; "pedir la cuenta" es otro aviso; atender registra quién', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const first = await call(table.qrToken, diner, 'WAITER');
    const again = await call(table.qrToken, await dinerFor(table.qrToken), 'WAITER');
    expect(first).toMatchObject({
      created: true,
      cooldownSeconds: TABLE_CALL_LIMITS.cooldownSeconds,
    });
    expect(again.created).toBe(false);
    expect(again.call.id).toBe(first.call.id);
    const bill = await call(table.qrToken, diner, 'BILL');
    expect(bill.created).toBe(true);

    const status = await new GetDinerStatus(service, activity).execute(table.qrToken, diner);
    expect(status.calls.map((item) => item.type).sort()).toEqual(['BILL', 'WAITER']);

    const attended = await new AttendTableCall(tables, activity, events).execute(
      ownerUserId,
      first.call.id,
    );
    expect(attended).toMatchObject({ status: 'ATTENDED' });
    const row = await prisma.tableCall.findUniqueOrThrow({ where: { id: first.call.id } });
    expect(row.attendedByUserId).toBe(ownerUserId);
    expect(row.attendedAt).toBeInstanceOf(Date);
  });

  it('después de atendida hay que esperar el cooldown para volver a llamar', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const start = new Date();
    const first = await call(table.qrToken, diner, 'WAITER', start);
    await activity.attendCall(businessId, first.call.id, ownerUserId, start);
    await expect(
      call(table.qrToken, diner, 'WAITER', new Date(start.getTime() + 20_000)),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
      details: { retryAfterSeconds: TABLE_CALL_LIMITS.cooldownSeconds - 20 },
    });
    await expect(
      call(
        table.qrToken,
        diner,
        'WAITER',
        new Date(start.getTime() + (TABLE_CALL_LIMITS.cooldownSeconds + 1) * 1000),
      ),
    ).resolves.toMatchObject({ created: true });
  });

  it('CARRERA: llamadas simultáneas dejan un solo aviso pendiente', async () => {
    const table = await newTable();
    const diners = await Promise.all(Array.from({ length: 5 }, () => dinerFor(table.qrToken)));
    const results = await Promise.all(diners.map((diner) => call(table.qrToken, diner, 'WAITER')));
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await prisma.tableCall.count({ where: { tableId: table.id, status: 'PENDING' } })).toBe(
      1,
    );
  });

  it('otro restaurante no ve ni atiende las llamadas; cerrar la cuenta las atiende', async () => {
    const table = await newTable();
    const diner = await dinerFor(table.qrToken);
    const { call: pending } = await call(table.qrToken, diner, 'BILL');
    await expect(
      new AttendTableCall(tables, activity, events).execute(otherOwnerUserId, pending.id),
    ).rejects.toMatchObject({ code: 'TABLE_CALL_NOT_FOUND' });
    expect(await activity.pendingCalls(otherBusinessId)).toEqual([]);

    await new CloseTableSession(tables, service).execute(ownerUserId, table.id).catch(() => {
      // Sin cuenta abierta (no hay pedidos): se abre y se cierra para probar la limpieza.
    });
    await service.openSession(businessId, table.id, new Date());
    await new CloseTableSession(tables, service).execute(ownerUserId, table.id);
    const row = await prisma.tableCall.findUniqueOrThrow({ where: { id: pending.id } });
    expect(row.status).toBe('ATTENDED');
  });

  // ── Cambio de mesa ──────────────────────────────────────────────────────────────

  it('a una mesa libre se cambia de inmediato con sus pedidos; la mesa origen queda libre', async () => {
    const from = await newTable();
    const to = await newTable(6);
    const diner = await dinerFor(from.qrToken);
    const pending = (await qrOrder(from.qrToken, diner)).toJSON();
    const accepted = (await qrOrder(from.qrToken, diner)).toJSON();
    await orders.approve(ownerUserId, accepted.id);

    const outcome = await move(from.qrToken, diner, to.number, 3);
    expect(outcome).toMatchObject({
      status: 'MOVED',
      table: { number: to.number, capacity: 6, qrToken: to.qrToken },
    });

    const moved = await prisma.order.findMany({ where: { id: { in: [pending.id, accepted.id] } } });
    const toSession = await prisma.tableSession.findFirstOrThrow({
      where: { tableId: to.id, status: 'OPEN' },
    });
    expect(moved.every((order) => order.tableId === to.id)).toBe(true);
    expect(moved.every((order) => order.tableSessionId === toSession.id)).toBe(true);
    // Sus estados no cambian.
    expect(moved.find((order) => order.id === accepted.id)?.status).toBe('PENDING');
    expect(moved.find((order) => order.id === pending.id)?.status).toBe('PENDING_APPROVAL');
    expect(await openSessions(from.id)).toBe(0);
    expect(await openSessions(to.id)).toBe(1);
    const log = await prisma.tableMove.findFirstOrThrow({ where: { fromTableId: from.id } });
    expect(log).toMatchObject({ toTableId: to.id, kind: 'DINER', movedByUserId: null });
    expect((log.orderIds as string[]).sort()).toEqual([pending.id, accepted.id].sort());

    // Ya no pide en la mesa que dejó; en la nueva sí, con la misma sesión.
    await expect(qrOrder(from.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_MOVED',
      details: { tableNumber: to.number, qrToken: to.qrToken },
    });
    await expect(qrOrder(to.qrToken, diner)).resolves.toBeTruthy();
    const back = await new StartDinerSession(service).execute(from.qrToken, diner);
    expect(back.movedTo).toEqual({ number: to.number, qrToken: to.qrToken });
  });

  it('la mesa origen sigue abierta si otro comensal la usa', async () => {
    const from = await newTable();
    const to = await newTable();
    const leaving = await dinerFor(from.qrToken);
    const staying = await dinerFor(from.qrToken);
    await qrOrder(from.qrToken, leaving);
    const stayingOrder = (await qrOrder(from.qrToken, staying)).toJSON();
    await move(from.qrToken, leaving, to.number);
    expect(await openSessions(from.id)).toBe(1);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: stayingOrder.id } });
    expect(row.tableId).toBe(from.id);
  });

  it('el comensal no puede pasarse a una mesa sin lugar ni a la misma', async () => {
    const from = await newTable();
    const small = await newTable(2);
    const diner = await dinerFor(from.qrToken);
    await expect(move(from.qrToken, diner, small.number, 3)).rejects.toMatchObject({
      code: 'TABLE_CAPACITY_EXCEEDED',
      details: { capacity: 2, partySize: 3 },
    });
    await expect(move(from.qrToken, diner, from.number)).rejects.toMatchObject({
      code: 'TABLE_MOVE_SAME_TABLE',
    });
    const options = await new GetMoveOptions(service, activity).execute(from.qrToken, diner, 3);
    expect(options.some((option) => option.number === small.number)).toBe(false);
    expect(options.some((option) => option.number === from.number)).toBe(false);
  });

  it('a una mesa ocupada queda una solicitud; el mesero la aprueba y las cuentas se unen', async () => {
    const from = await newTable();
    const to = await newTable(8);
    const host = await dinerFor(to.qrToken);
    await qrOrder(to.qrToken, host);
    const diner = await dinerFor(from.qrToken);
    const own = (await qrOrder(from.qrToken, diner)).toJSON();

    const requested = await move(from.qrToken, diner, to.number, 2);
    expect(requested.status).toBe('REQUESTED');
    if (requested.status !== 'REQUESTED') return;
    await expect(move(from.qrToken, diner, to.number, 2)).rejects.toMatchObject({
      code: 'MOVE_REQUEST_PENDING',
    });
    // Mientras espera, sigue en su mesa.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: own.id } })).tableId).toBe(from.id);

    await expect(decide(requested.request.id, true, otherOwnerUserId)).rejects.toMatchObject({
      code: 'MOVE_REQUEST_NOT_FOUND',
    });
    const outcome = await decide(requested.request.id, true);
    expect(outcome).toMatchObject({ stale: false, request: { status: 'APPROVED' } });
    const toSession = await prisma.tableSession.findFirstOrThrow({
      where: { tableId: to.id, status: 'OPEN' },
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: own.id } });
    expect(row).toMatchObject({ tableId: to.id, tableSessionId: toSession.id });
    expect(await openSessions(to.id)).toBe(1);
    expect(await openSessions(from.id)).toBe(0);
    const log = await prisma.tableMove.findFirstOrThrow({
      where: { moveRequestId: requested.request.id },
    });
    expect(log.movedByUserId).toBe(ownerUserId);
    await expect(decide(requested.request.id, false)).rejects.toMatchObject({
      code: 'MOVE_REQUEST_NOT_PENDING',
    });
  });

  it('rechazar deja al comensal en su mesa; cancelar su solicitud le permite pedir otra', async () => {
    const from = await newTable();
    const to = await newTable();
    await qrOrder(to.qrToken, await dinerFor(to.qrToken));
    const diner = await dinerFor(from.qrToken);
    await qrOrder(from.qrToken, diner);

    const first = await move(from.qrToken, diner, to.number);
    if (first.status !== 'REQUESTED') throw new Error('Se esperaba una solicitud');
    await new CancelMoveRequest(service, activity, events).execute(
      from.qrToken,
      diner,
      first.request.id,
    );
    const second = await move(from.qrToken, diner, to.number);
    if (second.status !== 'REQUESTED') throw new Error('Se esperaba una solicitud');
    await decide(second.request.id, false);
    const status = await new GetDinerStatus(service, activity).execute(from.qrToken, diner);
    expect(status.moveRequest).toMatchObject({ id: second.request.id, status: 'REJECTED' });
    expect(await openSessions(from.id)).toBe(1);
  });

  it('si el comensal se cambia por su cuenta, su solicitud pendiente se cancela', async () => {
    const from = await newTable();
    const busy = await newTable();
    const free = await newTable();
    await qrOrder(busy.qrToken, await dinerFor(busy.qrToken));
    const diner = await dinerFor(from.qrToken);
    await qrOrder(from.qrToken, diner);
    const requested = await move(from.qrToken, diner, busy.number);
    if (requested.status !== 'REQUESTED') throw new Error('Se esperaba una solicitud');
    await move(from.qrToken, diner, free.number);
    const row = await prisma.tableMoveRequest.findUniqueOrThrow({
      where: { id: requested.request.id },
    });
    expect(row.status).toBe('CANCELLED');
  });

  it('CARRERA: dos comensales a la misma mesa libre → uno se cambia y el otro recibe TABLE_NOT_FREE', async () => {
    const a = await newTable();
    const b = await newTable();
    const target = await newTable();
    const dinerA = await dinerFor(a.qrToken);
    const dinerB = await dinerFor(b.qrToken);
    await qrOrder(a.qrToken, dinerA);
    await qrOrder(b.qrToken, dinerB);
    const results = await Promise.allSettled([
      move(a.qrToken, dinerA, target.number),
      move(b.qrToken, dinerB, target.number),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'TABLE_NOT_FREE' });
    expect(await openSessions(target.id)).toBe(1);
  });

  // ── Fase 5: cambio de mesa del mesero y alertas ─────────────────────────────────

  const staffMove = (
    fromTableId: string,
    input: Partial<StaffMoveInput> & { toTableId: string },
    owner = ownerUserId,
  ) =>
    new StaffMoveTable(tables, activity, events).execute(owner, fromTableId, {
      mode: 'FULL',
      orderIds: [],
      dinerSessionIds: [],
      partySize: 2,
      force: false,
      reason: null,
      ...input,
    });

  it('cuenta completa: la misma cuenta pasa a la mesa libre con pedidos, comensales y llamadas', async () => {
    const from = await newTable();
    const to = await newTable();
    const diner = await dinerFor(from.qrToken);
    const order = (await qrOrder(from.qrToken, diner)).toJSON();
    await orders.approve(ownerUserId, order.id);
    await call(from.qrToken, diner, 'BILL');
    const before = await prisma.tableSession.findFirstOrThrow({
      where: { tableId: from.id, status: 'OPEN' },
    });

    const result = await staffMove(from.id, { toTableId: to.id, reason: 'Se movieron a terraza' });
    expect(result).toMatchObject({ originClosed: true, orderIds: [order.id] });
    expect(await openSessions(from.id)).toBe(0);
    const after = await prisma.tableSession.findFirstOrThrow({
      where: { tableId: to.id, status: 'OPEN' },
    });
    expect(after.id).toBe(before.id);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row).toMatchObject({ tableId: to.id, tableSessionId: before.id, status: 'PENDING' });
    expect(
      await prisma.tableCall.count({ where: { tableId: to.id, status: 'PENDING', type: 'BILL' } }),
    ).toBe(1);
    const log = await prisma.tableMove.findFirstOrThrow({ where: { fromTableId: from.id } });
    expect(log).toMatchObject({
      kind: 'STAFF_FULL',
      movedByUserId: ownerUserId,
      reason: 'Se movieron a terraza',
    });
    // El comensal que vuelve al QR viejo se entera de su mesa nueva.
    await expect(qrOrder(from.qrToken, diner)).rejects.toMatchObject({
      code: 'DINER_MOVED',
      details: { tableNumber: to.number },
    });
    // A una mesa ocupada no se mueve la cuenta completa (se unen).
    const other = await newTable();
    await qrOrder(other.qrToken, await dinerFor(other.qrToken));
    await expect(staffMove(to.id, { toTableId: other.id })).rejects.toMatchObject({
      code: 'TABLE_NOT_FREE',
    });
  });

  it('unir cuentas: todo pasa a la cuenta de la mesa ocupada y la origen se cierra', async () => {
    const from = await newTable();
    const to = await newTable(8);
    const dinerFrom = await dinerFor(from.qrToken);
    const dinerTo = await dinerFor(to.qrToken);
    const a = (await qrOrder(from.qrToken, dinerFrom)).toJSON();
    const b = (await qrOrder(to.qrToken, dinerTo)).toJSON();
    await orders.approve(ownerUserId, a.id);
    await orders.approve(ownerUserId, b.id);
    await call(from.qrToken, dinerFrom, 'WAITER');
    await call(to.qrToken, dinerTo, 'WAITER');

    await expect(
      staffMove(from.id, { toTableId: (await newTable()).id, mode: 'MERGE' }),
    ).rejects.toMatchObject({
      code: 'TABLE_NOT_OCCUPIED',
    });
    await staffMove(from.id, { toTableId: to.id, mode: 'MERGE' });
    expect(await openSessions(from.id)).toBe(0);
    expect(await openSessions(to.id)).toBe(1);
    expect((await service.findWithSession(businessId, to.id))!.session).toMatchObject({
      acceptedCount: 2,
      acceptedTotal: 200,
    });
    // No quedan dos llamadas pendientes del mismo tipo en la mesa destino.
    expect(
      await prisma.tableCall.count({
        where: { tableId: to.id, status: 'PENDING', type: 'WAITER' },
      }),
    ).toBe(1);
    expect(await prisma.tableCall.count({ where: { tableId: from.id, status: 'PENDING' } })).toBe(
      0,
    );
  });

  it('parcial: solo los pedidos o comensales elegidos cambian de mesa', async () => {
    const from = await newTable();
    const to = await newTable();
    const stays = await dinerFor(from.qrToken);
    const leaves = await dinerFor(from.qrToken);
    const staysOrder = (await qrOrder(from.qrToken, stays)).toJSON();
    const staysSecond = (await qrOrder(from.qrToken, stays)).toJSON();
    const leavesOrder = (await qrOrder(from.qrToken, leaves)).toJSON();

    await expect(staffMove(from.id, { toTableId: to.id, mode: 'PARTIAL' })).rejects.toMatchObject({
      code: 'TABLE_MOVE_NOTHING_SELECTED',
    });
    // Un pedido suelto y un comensal completo (con todos sus pedidos).
    const result = await staffMove(from.id, {
      toTableId: to.id,
      mode: 'PARTIAL',
      orderIds: [staysSecond.id],
      dinerSessionIds: [
        (await prisma.order.findUniqueOrThrow({ where: { id: leavesOrder.id } })).dinerSessionId!,
      ],
    });
    expect(result.originClosed).toBe(false);
    expect([...result.orderIds].sort()).toEqual([staysSecond.id, leavesOrder.id].sort());
    expect((await prisma.order.findUniqueOrThrow({ where: { id: staysOrder.id } })).tableId).toBe(
      from.id,
    );
    expect(await openSessions(from.id)).toBe(1);
    expect(await openSessions(to.id)).toBe(1);
    // El comensal movido ya pide en la mesa nueva; el otro sigue en la suya.
    await expect(qrOrder(to.qrToken, leaves)).resolves.toBeTruthy();
    await expect(qrOrder(from.qrToken, stays)).resolves.toBeTruthy();

    // Un pedido que no es de esta cuenta no se puede mover desde aquí.
    await expect(
      staffMove(from.id, { toTableId: to.id, mode: 'PARTIAL', orderIds: [leavesOrder.id] }),
    ).rejects.toMatchObject({ code: 'TABLE_MOVE_SELECTION_CHANGED' });
  });

  it('si la mesa destino no alcanza avisa, y el mesero puede forzarlo', async () => {
    const from = await newTable();
    const small = await newTable(2);
    await qrOrder(from.qrToken, await dinerFor(from.qrToken));
    await expect(staffMove(from.id, { toTableId: small.id, partySize: 4 })).rejects.toMatchObject({
      code: 'TABLE_CAPACITY_EXCEEDED',
      details: { capacity: 2, partySize: 4 },
    });
    expect(await openSessions(from.id)).toBe(1);
    await expect(
      staffMove(from.id, { toTableId: small.id, partySize: 4, force: true }),
    ).resolves.toMatchObject({ originClosed: true });
  });

  it('CARRERA: dos cuentas movidas a la misma mesa libre → una se mueve y la otra recibe TABLE_NOT_FREE', async () => {
    const a = await newTable();
    const b = await newTable();
    const target = await newTable();
    await qrOrder(a.qrToken, await dinerFor(a.qrToken));
    await qrOrder(b.qrToken, await dinerFor(b.qrToken));
    const results = await Promise.allSettled([
      staffMove(a.id, { toTableId: target.id }),
      staffMove(b.id, { toTableId: target.id }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'TABLE_NOT_FREE' });
    expect(await openSessions(target.id)).toBe(1);
  });

  it('otro restaurante no mueve mesas de este', async () => {
    const from = await newTable();
    const to = await newTable();
    await qrOrder(from.qrToken, await dinerFor(from.qrToken));
    await expect(staffMove(from.id, { toTableId: to.id }, otherOwnerUserId)).rejects.toMatchObject({
      code: 'TABLE_NOT_FOUND',
    });
    expect(await openSessions(from.id)).toBe(1);
  });

  it('alertas: llamadas, pedidos por aceptar y solicitudes, de la más antigua a la más nueva', async () => {
    const table = await newTable();
    const busy = await newTable();
    await qrOrder(busy.qrToken, await dinerFor(busy.qrToken));
    const diner = await dinerFor(table.qrToken);
    const pending = (await qrOrder(table.qrToken, diner)).toJSON();
    await call(table.qrToken, diner, 'WAITER');
    await move(table.qrToken, diner, busy.number);

    const alerts = await new GetTableAlerts(tables, activity).execute(ownerUserId);
    expect(alerts.calls.some((item) => item.tableId === table.id)).toBe(true);
    expect(alerts.pendingApprovals.find((item) => item.orderId === pending.id)).toMatchObject({
      tableNumber: table.number,
      total: 100,
      itemCount: 1,
    });
    expect(alerts.moveRequests.some((item) => item.fromTableId === table.id)).toBe(true);
    const times = alerts.calls.map((item) => item.createdAt.getTime());
    expect(times).toEqual([...times].sort((x, y) => x - y));
    const other = await new GetTableAlerts(tables, activity).execute(otherOwnerUserId);
    expect(other).toEqual({ calls: [], pendingApprovals: [], moveRequests: [] });
  });
});
