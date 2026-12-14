import type { RequestHandler } from 'express';
import { prisma } from '@/libs/prisma.js';
import { publicMenuCache } from '../../infrastructure/cache/PublicMenuCache.js';
import { createMenuResponseCache } from '@/shared/cache/CreateMenuResponseCache.js';
import { PrismaPublicBusinessRepository } from '../../infrastructure/persistence/PrismaPublicBusinessRepository.js';

const catalogSource = new PrismaPublicBusinessRepository(prisma);

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Este middleware se monta con `router.use` en varios routers que comparten el prefijo
// `/api/v1/businesses`, así que una misma petición puede atravesarlo muchas veces. Solo la
// primera pasada registra la invalidación: el resultado depende de `originalUrl`, que es el mismo
// en todas, y así no se acumulan listeners `finish` (MaxListenersExceededWarning) ni consultas.
const registeredResponses = new WeakSet<object>();

// Rutas que nunca cambian el menú público ni el armado del menú. Pasan por este middleware solo
// porque comparten el prefijo `/api/v1/businesses`; se descartan sin consultar la base: crear un
// pedido o moverlo de etapa no debe buscar el negocio, invalidar la caché ni rearmar el catálogo
// (con la base lejos, eso competía con la cocina por las conexiones en plena hora pico).
// Los clientes y sus cupones personales tampoco forman parte del menú público: el resumen del
// cupón en el checkout es un POST anónimo y no debe rearmar el catálogo en cada teléfono escrito.
const NON_CATALOG_RESOURCES = new Set(['orders', 'tables', 'customers', 'customer-discount']);

/** ¿La ruta es de pedidos, mesas o clientes? (`/businesses/orders/…` o `/businesses/:id/orders/…`) */
export function isNonCatalogRequest(originalUrl: string): boolean {
  const segments = (originalUrl.split('?')[0] ?? '').split('/').filter(Boolean);
  const apiIndex = segments.indexOf('businesses');
  if (apiIndex < 0) return false;
  const [first, second] = segments.slice(apiIndex + 1);
  return (
    (first !== undefined && NON_CATALOG_RESOURCES.has(first)) ||
    (second !== undefined && NON_CATALOG_RESOURCES.has(second))
  );
}

/** Invalidates only catalog-affecting routers after their database response succeeds. */
export const invalidatePublicMenuAfterSuccess: RequestHandler = (request, response, next) => {
  if (!MUTATING_METHODS.has(request.method)) return next();
  if (isNonCatalogRequest(request.originalUrl)) return next();
  if (registeredResponses.has(response)) return next();
  registeredResponses.add(response);
  // Resolve before the mutation as well so deletes can still invalidate a business
  // that no longer exists by the time the response finishes.
  const businessBeforeMutation = resolveBusinessId(request).catch(() => null);
  response.once('finish', () => {
    if (response.statusCode < 200 || response.statusCode >= 300) return;
    if (request.user?.id) void createMenuResponseCache.invalidateUser(request.user.id);
    void businessBeforeMutation.then(async (before) => {
      const businessId = before ?? (await resolveBusinessId(request).catch(() => null));
      if (!businessId) return;
      const slug = await publicMenuCache.invalidateBusiness(businessId);
      // Solo los menús que estaban en caché (con visitas recientes) se vuelven a armar.
      if (slug) publicMenuCache.scheduleRebuild(slug, () => catalogSource.getCatalogBySlug(slug));
    });
  });
  next();
};

async function resolveBusinessId(request: Parameters<RequestHandler>[0]): Promise<string | null> {
  const path = request.originalUrl.split('?')[0] ?? '';
  const segments = path.split('/').filter(Boolean);
  const apiIndex = segments.indexOf('businesses');
  const resource = apiIndex >= 0 ? segments.slice(apiIndex + 1) : [];
  const first = resource[0];
  const second = resource[1];

  if (!first) return null;
  if (
    second === 'menus' ||
    second === 'categories' ||
    second === 'products' ||
    second === 'discounts'
  ) {
    return first;
  }
  if (
    first === 'settings' ||
    first === 'payment-card' ||
    first === 'delivery-settings' ||
    first === 'ordering-hours'
  ) {
    return businessForUser(request);
  }
  if (first === 'menus') return businessFromMenu(resource[1]);
  if (first === 'categories') return businessFromCategory(resource[1]);
  if (first === 'products') return businessFromProduct(resource[1]);
  if (first === 'option-groups') return businessFromOptionGroup(resource[1]);
  if (first === 'global-option-groups') return businessForUser(request);
  if (first === 'options') return businessFromOption(resource[1]);
  if (first === 'businesses') return first;
  return businessFromBusiness(first);
}

async function businessForUser(request: Parameters<RequestHandler>[0]): Promise<string | null> {
  if (!request.user?.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: request.user.id },
    select: { businessId: true },
  });
  return user?.businessId ?? null;
}

async function businessFromBusiness(id: string): Promise<string | null> {
  const row = await prisma.business.findUnique({ where: { id }, select: { id: true } });
  return row?.id ?? null;
}

async function businessFromMenu(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.menu.findUnique({ where: { id }, select: { businessId: true } });
  return row?.businessId ?? null;
}

async function businessFromCategory(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.category.findUnique({ where: { id }, select: { businessId: true } });
  return row?.businessId ?? null;
}

async function businessFromProduct(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.product.findUnique({ where: { id }, select: { businessId: true } });
  return row?.businessId ?? null;
}

async function businessFromOptionGroup(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.productOptionGroup.findUnique({
    where: { id },
    select: { product: { select: { businessId: true } } },
  });
  return row?.product.businessId ?? null;
}

async function businessFromOption(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.productOption.findUnique({
    where: { id },
    select: { optionGroup: { select: { product: { select: { businessId: true } } } } },
  });
  return row?.optionGroup.product.businessId ?? null;
}
