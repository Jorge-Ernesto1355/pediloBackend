import type { OrderingHoursView } from '../../application/useCases/hoursUseCases.js';

/** Estado de pedidos que ven los clientes: mismo contrato en mesa, menú público y el 409. */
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

export type OrderingDTO = NonNullable<ReturnType<typeof toOrderingDTO>>;

export const MENU_DISABLED_MESSAGE = 'Por ahora no estamos recibiendo pedidos en línea.';

/**
 * Estado para el menú público: el horario más el switch del dueño. Con el menú apagado no se
 * aceptan pedidos (reason MENU_DISABLED) aunque el horario esté abierto; no hay hora de
 * reapertura porque depende del dueño. Las mesas siguen usando toOrderingDTO.
 */
export function toPublicMenuOrderingDTO(view: OrderingHoursView | null) {
  const dto = toOrderingDTO(view);
  if (!view || !dto || view.publicMenuEnabled) return dto;
  return {
    ...dto,
    acceptingOrders: false,
    reason: 'MENU_DISABLED' as const,
    message: MENU_DISABLED_MESSAGE,
    ordersUntil: null,
    nextOpenAt: null,
  };
}
