/**
 * Restaurante con volumen realista para medir rendimiento (consultas por petición, índices).
 * SOLO base local: se niega a correr si DATABASE_URL no apunta a localhost.
 *
 *   BACKEND_URL=http://localhost:3001 npx tsx src/scripts/seedPerformance.ts
 *
 * Cuenta, negocio y ajustes se crean por la API (como un dueño real); el volumen (menú,
 * clientes y 90 días de pedidos con fechas repartidas) va directo a la base. Es idempotente:
 * si el negocio ya tiene pedidos, no vuelve a sembrar.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';

const EMAIL = process.env.PERF_SEED_EMAIL ?? 'perf-seed@pedilo.test';
const PASSWORD = process.env.PERF_SEED_PASSWORD ?? 'Strong-pass-123';
const SLUG = process.env.PERF_SEED_SLUG ?? 'perf-restaurante';
const DAYS = Number(process.env.PERF_SEED_DAYS ?? 90);
const ORDERS_PER_DAY = Number(process.env.PERF_SEED_ORDERS_PER_DAY ?? 45);
const CUSTOMERS = Number(process.env.PERF_SEED_CUSTOMERS ?? 800);
const BACKEND = (process.env.BACKEND_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const API = `${BACKEND}/api/v1`;

function assertLocalDatabase() {
  const url = process.env.DATABASE_URL ?? '';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    // sin URL válida no se siembra
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.PEDILO_ENV !== 'local') {
    console.error('seedPerformance solo corre contra una base local (PEDILO_ENV=local).');
    process.exit(1);
  }
}

let cookie = '';
async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      accept: 'application/json',
      ...(init.body && !isForm ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: init.body ? (isForm ? (init.body as FormData) : JSON.stringify(init.body)) : undefined,
  });
  const setCookies = response.headers.getSetCookie?.() ?? [];
  if (setCookies.length) cookie = setCookies.map((value) => value.split(';')[0]).join('; ');
  const text = await response.text();
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${response.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

async function ensureOwnerAndBusiness(): Promise<{ businessId: string; userId: string }> {
  try {
    await api('/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
  } catch {
    await api('/auth/register', {
      method: 'POST',
      body: {
        name: 'Perf Seed',
        email: EMAIL,
        password: PASSWORD,
        acceptLegalDocuments: true,
        ageDeclaration: true,
      },
    });
    await api('/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
  }
  let business: { id: string } | null = null;
  try {
    const body = await api<{ business?: { id: string } }>('/businesses/mine');
    business = body.business ?? null;
  } catch {
    business = null;
  }
  if (!business) {
    const form = new FormData();
    form.set('name', 'Perf Restaurante');
    form.set('slug', SLUG);
    form.set('description', 'Restaurante con volumen realista para medir rendimiento.');
    form.set('ubication', 'Mazatlán, Sinaloa');
    form.set(
      'businessSchedule',
      JSON.stringify({
        days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
          (key) => ({ key, label: key.slice(0, 3), enabled: true }),
        ),
        openTime: '00:00',
        closeTime: '23:59',
      }),
    );
    business = (await api<{ business: { id: string } }>('/businesses', { method: 'POST', body: form }))
      .business;
  }
  try {
    await api('/businesses/settings', {
      method: 'POST',
      body: { whatsapp: '6981119319', currency: 'MXN', timezone: 'America/Mazatlan' },
    });
  } catch {
    await api('/businesses/settings', {
      method: 'PATCH',
      body: { whatsapp: '6981119319', currency: 'MXN', timezone: 'America/Mazatlan' },
    });
  }
  const prisma = new PrismaClient();
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  await prisma.$disconnect();
  return { businessId: business.id, userId: user.id };
}

// Pseudoaleatorio con semilla: el mismo volumen en cada corrida.
let seed = 20261213;
function random() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
const id = () => `perf${randomBytes(10).toString('hex')}`;

const CATEGORIES = ['Tacos', 'Tortas', 'Quesadillas', 'Platillos', 'Bebidas', 'Postres'];

async function seedVolume(prisma: PrismaClient, businessId: string) {
  if ((await prisma.order.count({ where: { businessId } })) > 0) {
    console.log('El negocio ya tiene pedidos: no se vuelve a sembrar.');
    return;
  }
  const menu = await prisma.menu.create({ data: { businessId, name: 'Menú principal' } });
  const products: { id: string; name: string; price: number; options: { name: string; price: number }[] }[] = [];
  for (const [categoryIndex, categoryName] of CATEGORIES.entries()) {
    const category = await prisma.category.create({
      data: { businessId, menuId: menu.id, name: categoryName, sortOrder: categoryIndex },
    });
    for (let index = 0; index < 10; index += 1) {
      const price = 25 + Math.round(random() * 22) * 5;
      const productId = id();
      const name = `${categoryName.replace(/s$/, '')} ${index + 1}`;
      await prisma.product.create({
        data: {
          id: productId,
          businessId,
          categoryId: category.id,
          name,
          description: `Descripción de ${name.toLowerCase()} para medir el catálogo.`,
          price,
          sortOrder: index,
        },
      });
      const options: { name: string; price: number }[] = [];
      if (index % 3 === 0) {
        const group = await prisma.productOptionGroup.create({
          data: { productId, name: 'Extras', maxSelections: 3 },
        });
        for (const [optionIndex, optionName] of ['Queso', 'Aguacate', 'Cebolla asada', 'Salsa extra'].entries()) {
          const optionPrice = optionIndex === 3 ? 0 : 10;
          await prisma.productOption.create({
            data: { optionGroupId: group.id, name: optionName, price: optionPrice, sortOrder: optionIndex },
          });
          options.push({ name: optionName, price: optionPrice });
        }
      }
      products.push({ id: productId, name, price, options });
    }
  }

  const customers = Array.from({ length: CUSTOMERS }, (_, index) => ({
    id: id(),
    businessId,
    name: `Cliente ${index + 1}`,
    phone: `669${String(1000000 + index).padStart(7, '0')}`,
  }));
  await prisma.customer.createMany({ data: customers });

  const now = Date.now();
  let orderNumber = 0;
  const orders: Prisma.OrderCreateManyInput[] = [];
  const items: Prisma.OrderItemCreateManyInput[] = [];
  const itemOptions: Prisma.OrderItemOptionCreateManyInput[] = [];
  const history: Prisma.OrderStatusHistoryCreateManyInput[] = [];
  for (let day = DAYS - 1; day >= 0; day -= 1) {
    const dayOrders = Math.round(ORDERS_PER_DAY * (0.6 + random() * 0.8));
    for (let index = 0; index < dayOrders; index += 1) {
      orderNumber += 1;
      // Horas de servicio, de 12:00 a 23:00 (los de hoy, hasta ahora).
      const startOfDay = new Date(now - day * 86_400_000);
      startOfDay.setHours(12, 0, 0, 0);
      let createdAt = new Date(startOfDay.getTime() + random() * 11 * 3_600_000);
      if (createdAt.getTime() > now) createdAt = new Date(now - random() * 3 * 3_600_000);
      const isToday = day === 0;
      const recent = now - createdAt.getTime() < 40 * 60_000;
      const status: Prisma.OrderCreateManyInput['status'] =
        random() < 0.05 ? 'CANCELLED' : isToday && recent ? pick(['PENDING', 'PREPARING', 'READY'] as const) : 'READY';
      const source = random() < 0.4 ? 'PUBLIC' : 'RESTAURANT';
      const customer = random() < 0.7 ? pick(customers) : null;
      const orderId = id();
      let subtotal = 0;
      const lineCount = 1 + Math.floor(random() * 4);
      for (let line = 0; line < lineCount; line += 1) {
        const product = pick(products);
        const quantity = 1 + Math.floor(random() * 3);
        const itemId = id();
        const chosen = product.options.length && random() < 0.5 ? product.options.slice(0, 1 + Math.floor(random() * 2)) : [];
        const unit = product.price + chosen.reduce((sum, option) => sum + option.price, 0);
        subtotal += unit * quantity;
        items.push({
          id: itemId,
          orderId,
          productId: product.id,
          productName: product.name,
          unitPrice: unit,
          unitPriceOriginal: unit,
          unitPriceFinal: unit,
          quantity,
          subtotal: unit * quantity,
        });
        for (const option of chosen)
          itemOptions.push({ id: id(), orderItemId: itemId, name: option.name, price: option.price });
      }
      const handedOver = status === 'READY' && !(isToday && recent);
      orders.push({
        id: orderId,
        businessId,
        customerId: customer?.id ?? null,
        customerName: customer?.name ?? null,
        customerPhone: customer?.phone ?? null,
        orderNumber,
        status,
        source,
        fulfillmentType: pick(['DINE_IN', 'DINE_IN', 'PICKUP'] as const),
        subtotal,
        total: subtotal,
        createdAt,
        updatedAt: createdAt,
        approvedAt: source === 'PUBLIC' ? createdAt : null,
        handedOverAt: handedOver ? new Date(createdAt.getTime() + 25 * 60_000) : null,
        cancelledAt: status === 'CANCELLED' ? new Date(createdAt.getTime() + 5 * 60_000) : null,
      });
      const steps: Prisma.OrderStatusHistoryCreateManyInput['status'][] =
        status === 'CANCELLED' ? ['PENDING', 'CANCELLED'] : status === 'PENDING' ? ['PENDING'] : status === 'PREPARING' ? ['PENDING', 'PREPARING'] : ['PENDING', 'PREPARING', 'READY'];
      steps.forEach((step, stepIndex) =>
        history.push({ id: id(), orderId, status: step, createdAt: new Date(createdAt.getTime() + stepIndex * 8 * 60_000) }),
      );
    }
  }
  const chunk = async <T>(rows: T[], write: (batch: T[]) => Promise<unknown>) => {
    for (let start = 0; start < rows.length; start += 2_000) await write(rows.slice(start, start + 2_000));
  };
  await chunk(orders, (batch) => prisma.order.createMany({ data: batch }));
  await chunk(items, (batch) => prisma.orderItem.createMany({ data: batch }));
  await chunk(itemOptions, (batch) => prisma.orderItemOption.createMany({ data: batch }));
  await chunk(history, (batch) => prisma.orderStatusHistory.createMany({ data: batch }));
  console.log(
    `Sembrado: ${products.length} productos, ${customers.length} clientes, ${orders.length} pedidos, ${items.length} renglones, ${itemOptions.length} opciones, ${history.length} cambios de estado.`,
  );
}

async function main() {
  assertLocalDatabase();
  const { businessId } = await ensureOwnerAndBusiness();
  const prisma = new PrismaClient();
  try {
    await seedVolume(prisma, businessId);
  } finally {
    await prisma.$disconnect();
  }
  console.log(`Listo: ${EMAIL} / negocio ${SLUG} (${businessId}).`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
