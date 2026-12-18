import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextOrderNumber } from './orderNumber.js';

// Integración con PostgreSQL real (candado por negocio con transacciones simultáneas). Solo con:
//   RUN_ORDER_DATABASE_INTEGRATION=true ORDER_TEST_DATABASE_URL=postgresql://…/<base de pruebas>
// y únicamente contra una base local o cuyo nombre indique pruebas (nunca producción).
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

const databaseUrl = process.env.ORDER_TEST_DATABASE_URL;
const enabled =
  process.env.RUN_ORDER_DATABASE_INTEGRATION === 'true' && isDedicatedTestDatabase(databaseUrl);
const describeDatabase = enabled ? describe : describe.skip;

describeDatabase('Número de pedido · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  const run = randomUUID().slice(0, 8);
  const businessId = `order-number-it-${run}`;
  const otherBusinessId = `order-number-it-other-${run}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    for (const id of [businessId, otherBusinessId])
      await prisma.business.create({ data: { id, name: 'Integración números', slug: id } });
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { businessId: { in: [businessId, otherBusinessId] } } });
    await prisma.business.deleteMany({ where: { id: { in: [businessId, otherBusinessId] } } });
    await prisma.$disconnect();
  });

  function createOrder(id: string) {
    return prisma.$transaction(async (tx) => {
      const orderNumber = await nextOrderNumber(tx, id);
      await tx.order.create({
        data: { businessId: id, orderNumber, status: 'PENDING', subtotal: 10, total: 10 },
      });
      return orderNumber;
    });
  }

  it('20 pedidos simultáneos del mismo negocio reciben números distintos y seguidos', async () => {
    const numbers = await Promise.all(Array.from({ length: 20 }, () => createOrder(businessId)));
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('cada negocio lleva su propia numeración', async () => {
    const [first, second] = await Promise.all([
      createOrder(otherBusinessId),
      createOrder(otherBusinessId),
    ]);
    expect([first, second].sort()).toEqual([1, 2]);
  });
});
