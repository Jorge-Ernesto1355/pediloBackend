import type { Request, RequestHandler } from 'express';
import type { OrderingHoursView } from '@/modules/hours/application/useCases/hoursUseCases.js';

/**
 * Escrituras públicas de mesa que SÍ se permiten con el restaurante cerrado: abrir la página
 * (sesión anónima) y deshacer algo propio (cancelar un pedido pendiente o una solicitud de
 * cambio). Todo lo demás —pedir, llamar al mesero, cambiarse de mesa y cualquier endpoint que
 * se agregue después— queda bloqueado por defecto.
 */
const ALLOWED_WHEN_CLOSED = [
  /^\/diner-session\/?$/,
  /^\/orders\/[^/]+\/cancel\/?$/,
  /^\/move-requests\/[^/]+\/cancel\/?$/,
];

/** Pedidos nuevos: se cortan en la "última orden" aunque el restaurante siga abierto. */
const NEW_ORDER = /^\/orders\/?$/;

/**
 * Qué exige cada escritura: `orders` (pedir) necesita que se acepten pedidos; el resto (llamar
 * al mesero, pedir la cuenta, cambiarse de mesa) solo que el restaurante siga abierto, para que
 * después de la última orden aún se pueda pedir la cuenta.
 */
export function requirementFor(method: string, path: string): 'none' | 'orders' | 'open' {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return 'none';
  if (ALLOWED_WHEN_CLOSED.some((pattern) => pattern.test(path))) return 'none';
  return NEW_ORDER.test(path) ? 'orders' : 'open';
}

export function toOrderingDTO(view: OrderingHoursView | null) {
  if (!view) return null;
  return {
    acceptingOrders: view.status.acceptingOrders,
    open: view.status.open,
    reason: view.status.reason,
    message: view.message,
    closesAt: view.status.closesAt?.toISOString() ?? null,
    ordersUntil: view.status.ordersUntil?.toISOString() ?? null,
    nextOpenAt: view.status.nextOpenAt?.toISOString() ?? null,
  };
}

/**
 * Middleware ÚNICO "restaurante abierto" para todos los endpoints públicos de mesa. Decide con la
 * hora del servidor en la zona del restaurante, en el momento de la petición; nunca confía en la
 * hora del dispositivo ni en lo que muestre el frontend.
 *
 * Responde 409 RESTAURANT_CLOSED (el proyecto usa 409 para "no se puede en este estado" y 403
 * para permisos) con un mensaje amable y la siguiente apertura; sin detalles internos.
 */
export function requireRestaurantOpen(deps: {
  /** Restaurante dueño del QR; null si el token no existe (el handler responde 404). */
  businessIdForToken: (qrToken: string) => Promise<string | null>;
  statusFor: (businessId: string) => Promise<OrderingHoursView | null>;
}): RequestHandler {
  return (request: Request, response, next) => {
    const requirement = requirementFor(request.method, request.path);
    if (requirement === 'none') return next();
    const token = request.params.token;
    if (typeof token !== 'string' || !token) return next();
    // El limitador ya buscó la mesa (response.locals.publicTable); si no, se busca aquí.
    const known = response.locals?.publicTable as { businessId: string } | null | undefined;
    (known !== undefined
      ? Promise.resolve(known?.businessId ?? null)
      : deps.businessIdForToken(token)
    )
      .then(async (businessId) => {
        if (!businessId) return next();
        const view = await deps.statusFor(businessId);
        if (!view) return next();
        const allowed = requirement === 'orders' ? view.status.acceptingOrders : view.status.open;
        if (allowed) return next();
        response.setHeader('Cache-Control', 'no-store');
        response.status(409).json({
          error: {
            code: 'RESTAURANT_CLOSED',
            message:
              view.message ??
              (view.status.open
                ? 'Ya no estamos recibiendo pedidos por hoy.'
                : 'Cerrado por ahora.'),
            details: { nextOpenAt: view.status.nextOpenAt?.toISOString() ?? null },
          },
        });
      })
      .catch(next);
  };
}
