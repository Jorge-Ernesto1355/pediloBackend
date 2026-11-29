import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTableQrToken } from '../../domain/tableRules.js';
import { PrismaTableRepository } from './PrismaTableRepository.js';

// Integración con PostgreSQL real (índice único parcial y CHECKs). Solo con:
//   RUN_TABLES_DATABASE_INTEGRATION=true TABLES_TEST_DATABASE_URL=postgresql://…/<base local o de pruebas>
// Nunca contra producción: solo localhost o una base cuyo nombre indique pruebas.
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

describeDatabase('Mesas · PostgreSQL (integración)', () => {
  let prisma: PrismaClient;
  let repository: PrismaTableRepository;
  const run = randomUUID().slice(0, 8);
  const businessId = `tables-it-business-${run}`;
  const otherBusinessId = `tables-it-other-${run}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    repository = new PrismaTableRepository(prisma);
    await prisma.business.createMany({
      data: [
        { id: businessId, name: 'Mesas IT', slug: `tables-it-${run}` },
        { id: otherBusinessId, name: 'Mesas IT 2', slug: `tables-it-other-${run}` },
      ],
    });
  });

  afterAll(async () => {
    await prisma.business.deleteMany({ where: { id: { in: [businessId, otherBusinessId] } } });
    await prisma.$disconnect();
  });

  it('el número es único por restaurante entre mesas activas y se libera al eliminar', async () => {
    const [table] = await repository.create(businessId, [
      { number: 1, capacity: 4, qrToken: generateTableQrToken() },
    ]);
    await expect(
      repository.create(businessId, [{ number: 1, capacity: 2, qrToken: generateTableQrToken() }]),
    ).rejects.toMatchObject({ code: 'TABLE_NUMBER_TAKEN' });
    await expect(
      repository.create(otherBusinessId, [
        { number: 1, capacity: 2, qrToken: generateTableQrToken() },
      ]),
    ).resolves.toHaveLength(1);

    expect(await repository.archive(businessId, table!.id, new Date())).toBe(true);
    await expect(
      repository.create(businessId, [{ number: 1, capacity: 6, qrToken: generateTableQrToken() }]),
    ).resolves.toHaveLength(1);
  });

  it('un lote con un número repetido no deja mesas a medias', async () => {
    await repository.create(businessId, [
      { number: 20, capacity: 4, qrToken: generateTableQrToken() },
    ]);
    await expect(
      repository.create(
        businessId,
        [19, 20, 21].map((number) => ({ number, capacity: 4, qrToken: generateTableQrToken() })),
      ),
    ).rejects.toMatchObject({ code: 'TABLE_NUMBER_TAKEN', details: { numbers: [20] } });
    expect(await repository.findTakenNumbers(businessId, [19, 21])).toEqual([]);
  });

  it('la base rechaza capacidades fuera de 1–20 aunque se salte la validación', async () => {
    for (const capacity of [0, 21]) {
      await expect(
        prisma.diningTable.create({
          data: { businessId, number: 40, capacity, qrToken: generateTableQrToken() },
        }),
      ).rejects.toThrow();
    }
    await expect(
      prisma.diningTable.create({
        data: { businessId, number: 40, capacity: 20, qrToken: generateTableQrToken() },
      }),
    ).resolves.toMatchObject({ capacity: 20 });
  });

  it('no edita, elimina ni regenera mesas de otro restaurante', async () => {
    const [table] = await repository.create(businessId, [
      { number: 30, capacity: 4, qrToken: generateTableQrToken() },
    ]);
    expect(await repository.update(otherBusinessId, table!.id, { capacity: 9 })).toBeNull();
    expect(await repository.archive(otherBusinessId, table!.id, new Date())).toBe(false);
    expect(
      await repository.rotateQr(otherBusinessId, table!.id, generateTableQrToken(), new Date()),
    ).toBeNull();
    expect(await repository.findById(businessId, table!.id)).toMatchObject({ capacity: 4 });
  });

  it('editar al número de otra mesa activa responde TABLE_NUMBER_TAKEN', async () => {
    const [a, b] = await repository.create(
      businessId,
      [50, 51].map((number) => ({ number, capacity: 2, qrToken: generateTableQrToken() })),
    );
    await expect(repository.update(businessId, a!.id, { number: b!.number })).rejects.toMatchObject(
      { code: 'TABLE_NUMBER_TAKEN' },
    );
  });
});
