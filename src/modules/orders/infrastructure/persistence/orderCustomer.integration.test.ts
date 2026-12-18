import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveOrderCustomer } from './orderCustomer.js';

// Integración con PostgreSQL real (ON CONFLICT y concurrencia). Solo con:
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

describeDatabase('Cliente del pedido · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  const run = randomUUID().slice(0, 8);
  const businessId = `order-customer-it-${run}`;
  let sequence = 0;
  const nextPhone = () => `66${String(Date.now() % 1e6).padStart(6, '0')}${String((sequence += 1)).padStart(2, '0')}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.business.create({
      data: { id: businessId, name: 'Integración clientes', slug: `order-customer-it-${run}` },
    });
  });

  afterAll(async () => {
    await prisma.customer.deleteMany({ where: { businessId } });
    await prisma.business.delete({ where: { id: businessId } });
    await prisma.$disconnect();
  });

  it('crea al cliente nuevo con las mismas fechas que escribe Prisma', async () => {
    const phone = nextPhone();
    const before = Date.now();
    const saved = await prisma.$transaction((tx) =>
      saveOrderCustomer(tx, businessId, { name: 'Ana', phone }),
    );
    expect(saved).toMatchObject({ isDisabled: false, created: true });
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: saved.id } });
    expect(row).toMatchObject({ businessId, name: 'Ana', phone, isDisabled: false });
    // Sin corrimiento de zona horaria: la fecha guardada es la del momento de crear.
    expect(Math.abs(row.createdAt.getTime() - before)).toBeLessThan(5_000);
    expect(row.updatedAt.getTime()).toBe(row.createdAt.getTime());
  });

  it('devuelve al cliente existente sin cambiar su nombre ni su fecha de actualización', async () => {
    const phone = nextPhone();
    const existing = await prisma.customer.create({
      data: { businessId, name: 'Nombre original', phone, isDisabled: true },
    });
    const saved = await prisma.$transaction((tx) =>
      saveOrderCustomer(tx, businessId, { name: 'Otro nombre', phone }),
    );
    expect(saved).toEqual({ id: existing.id, isDisabled: true, created: false });
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: existing.id } });
    expect(row.name).toBe('Nombre original');
    expect(row.updatedAt.getTime()).toBe(existing.updatedAt.getTime());
  });

  it('el mismo teléfono en otro negocio es otro cliente', async () => {
    const phone = nextPhone();
    const otherBusinessId = `${businessId}-other`;
    await prisma.business.create({
      data: { id: otherBusinessId, name: 'Otro negocio', slug: `${businessId}-other` },
    });
    try {
      const other = await prisma.customer.create({ data: { businessId: otherBusinessId, phone } });
      const saved = await prisma.$transaction((tx) => saveOrderCustomer(tx, businessId, { phone }));
      expect(saved.created).toBe(true);
      expect(saved.id).not.toBe(other.id);
    } finally {
      await prisma.customer.deleteMany({ where: { businessId: otherBusinessId } });
      await prisma.business.delete({ where: { id: otherBusinessId } });
    }
  });

  it('dos pedidos simultáneos del mismo teléfono comparten un solo cliente', async () => {
    const phone = nextPhone();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        prisma.$transaction((tx) => saveOrderCustomer(tx, businessId, { name: 'Simultáneo', phone })),
      ),
    );
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await prisma.customer.count({ where: { businessId, phone } })).toBe(1);
  });
});
