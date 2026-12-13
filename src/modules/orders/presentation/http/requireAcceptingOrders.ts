import type { RequestHandler } from 'express';
import type { OrderingHoursView } from '@/modules/hours/application/useCases/hoursUseCases.js';
import { toPublicMenuOrderingDTO } from '@/modules/hours/presentation/http/orderingDTO.js';

/**
 * El menú público no puede crear pedidos fuera de horario (el catálogo está cacheado, así que
 * el frontend puede tener un estado viejo). Se decide con la hora del servidor, antes de crear.
 * También respeta el switch del menú público (apagado = no se aceptan pedidos).
 * Sin horario configurado o negocio desconocido se deja pasar (el controlador responde 404).
 */
export function requireAcceptingOrders(
  statusFor: (businessId: string) => Promise<OrderingHoursView | null>,
): RequestHandler {
  return (request, response, next) => {
    const businessId = String(request.params.businessId ?? '');
    statusFor(businessId)
      .then((view) => {
        const ordering = toPublicMenuOrderingDTO(view);
        if (!view || !ordering || ordering.acceptingOrders) return next();
        response.setHeader('Cache-Control', 'no-store');
        response.status(409).json({
          error: {
            code: 'RESTAURANT_CLOSED',
            message:
              ordering.message ??
              (ordering.open ? 'Ya no estamos recibiendo pedidos por hoy.' : 'Cerrado por ahora.'),
            ordering,
          },
        });
      })
      .catch(next);
  };
}
