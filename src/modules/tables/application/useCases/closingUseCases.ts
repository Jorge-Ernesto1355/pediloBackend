import type { OrderingHoursView } from '@/modules/hours/application/useCases/hoursUseCases.js';
import { CLOSED_REJECTION_REASON } from '../../domain/tableOrderLimits.js';
import type { TableOrderCreator } from '../ports/TableServiceRepository.js';
import type { TableEvents } from '../ports/TableActivityRepository.js';

/** Puerta de horario (OrderingHoursService del módulo de horario). */
export interface OrderingGate {
  statusFor(businessId: string): Promise<OrderingHoursView | null>;
}

export type Clock = () => Date;

/**
 * Al cerrar el restaurante (fuera de horario o "Cerrar ahora"), los pedidos por QR que nadie
 * aceptó pasan a "Rechazado: Restaurante cerrado". Los aceptados y las cuentas abiertas NO se
 * tocan: el mesero los termina y cobra con normalidad.
 *
 * Se ejecuta de dos formas (ver el reporte de la fase): un barrido periódico en el servidor y
 * una revisión al consultar las alertas del panel y al pulsar "Cerrar ahora".
 */
export class RejectPendingWhenClosed {
  constructor(
    private readonly orders: TableOrderCreator,
    private readonly hours: OrderingGate,
    private readonly events?: TableEvents,
    private readonly clock: Clock = () => new Date(),
  ) {}

  async forBusiness(businessId: string): Promise<number> {
    const view = await this.hours.statusFor(businessId);
    // "Última orden" ya pasó pero sigue abierto: lo pendiente aún se puede aceptar.
    if (!view || view.status.open) return 0;
    const rejected = await this.orders.rejectPendingApprovals(
      businessId,
      CLOSED_REJECTION_REASON,
      this.clock(),
    );
    if (rejected.length) this.events?.tablesUpdated(businessId, 'closed', []);
    return rejected.length;
  }

  async sweep(): Promise<number> {
    let total = 0;
    for (const businessId of await this.orders.businessesWithPendingApprovals()) {
      try {
        total += await this.forBusiness(businessId);
      } catch (error) {
        console.error(
          JSON.stringify({
            type: 'closing_sweep_error',
            businessId,
            error: error instanceof Error ? { name: error.name } : { name: 'UnknownError' },
          }),
        );
      }
    }
    return total;
  }
}
