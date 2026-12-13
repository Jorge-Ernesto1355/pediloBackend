import type { OrderStatus } from './entities/Order.js';

// Reglas de cambio de estado de un pedido por el endpoint de estado (cocina, comanda, mesas).
// Los estados de entrega a domicilio y los de pedidos por QR de mesa tienen su propio flujo.

const allowedTransitions: Record<OrderStatus, OrderStatus[]> = {
  // Cocina puede regresar un paso (Preparando → Entrando, Listo → Preparando) para corregir un
  // movimiento o deshacerlo. Nunca se saltan etapas.
  PENDING: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'PENDING', 'CANCELLED'],
  READY: ['PREPARING'],
  // Estados de entrega a domicilio: solo los mueve el flujo de entregas, nunca este endpoint.
  OUT_FOR_DELIVERY: [],
  DELIVERED: [],
  CANCELLED: [],
  // Pedidos por QR de mesa: solo salen de aquí con "Aceptar" o "Rechazar" (approve/reject),
  // nunca con este endpoint, para registrar quién lo decidió.
  PENDING_APPROVAL: [],
  REJECTED: [],
};

/** Entregas que ya están en marcha: con una de estas el pedido no puede regresar de etapa. */
const ACTIVE_DELIVERY_STATUSES = new Set(['PENDING', 'ACCEPTED', 'PICKED_UP']);

/** ¿Es regresar una etapa en cocina? (Preparando → Entrando o Listo → Preparando) */
export function isKitchenStepBack(from: OrderStatus, to: OrderStatus): boolean {
  return (from === 'PREPARING' && to === 'PENDING') || (from === 'READY' && to === 'PREPARING');
}

export type StatusChangeContext = {
  isDeliveryOrder: boolean;
  /** Estado de la entrega a domicilio del pedido, si tiene una. */
  deliveryStatus: string | null;
  /** El pedido es parte de una cuenta de mesa abierta. */
  inOpenTableSession?: boolean;
  /** Ya se entregó al cliente desde Listos (sale del tablero de cocina). */
  handedOver?: boolean;
};

/**
 * Reglas extra:
 * - Regresar una etapa solo mientras el pedido sigue en cocina: sin entregar al cliente y sin
 *   una entrega a domicilio pedida o en curso (el repartidor ya cuenta con él).
 * - Cuenta de mesa abierta: el mesero puede quitar un pedido ya servido ("Listo") antes de
 *   cobrar (se equivocaron de platillo, el cliente no lo quiso…). Queda registrado quién.
 * - A domicilio, "Lista" todavía no es final: se puede cancelar mientras no vaya en camino.
 * - "En camino" solo se cancela si la entrega falló (el dueño decide qué hacer).
 * - Con la entrega en manos del repartidor (PICKED_UP) no se puede cancelar.
 */
export function isStatusChangeAllowed(
  from: OrderStatus,
  to: OrderStatus,
  context: StatusChangeContext,
): boolean {
  const {
    isDeliveryOrder,
    deliveryStatus,
    inOpenTableSession = false,
    handedOver = false,
  } = context;
  if (to === 'CANCELLED' && deliveryStatus === 'PICKED_UP') return false;
  if (isKitchenStepBack(from, to))
    return !handedOver && !(deliveryStatus && ACTIVE_DELIVERY_STATUSES.has(deliveryStatus));
  if (allowedTransitions[from].includes(to)) return true;
  if (inOpenTableSession && to === 'CANCELLED' && from === 'READY') return true;
  if (!isDeliveryOrder || to !== 'CANCELLED') return false;
  if (from === 'READY') return true;
  if (from === 'OUT_FOR_DELIVERY') return deliveryStatus === 'FAILED';
  return false;
}
