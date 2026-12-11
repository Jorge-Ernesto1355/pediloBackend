import type { OrderFulfillmentType, OrderStatus } from './entities/Order.js';

// Seguimiento del cliente del menú público: lo único que ve es si su solicitud sigue en
// revisión, si el restaurante la aceptó (y en qué etapa va) o si la rechazó y por qué.

export type OrderTrackingState = 'REVIEWING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';

export interface OrderTracking {
  orderNumber: number;
  state: OrderTrackingState;
  /** Etapa real del pedido (solo informativa una vez aceptado). */
  status: OrderStatus;
  fulfillmentType: OrderFulfillmentType;
  businessName: string;
  createdAt: Date;
  /** Cuándo el restaurante aceptó o rechazó (null mientras sigue en revisión). */
  decidedAt: Date | null;
  /** Motivo que dio el restaurante al rechazar (o al cancelar después de aceptar). */
  reason: string | null;
  /** La opinión que ya dejó el cliente sobre este pedido (null si aún no opina). */
  feedback: { rating: number } | null;
  /** El pedido ya está listo o entregado y todavía se puede calificar. */
  canRate: boolean;
  /** Enlace del QR de reseñas del negocio (cuenta el escaneo); null si no lo configuró. */
  googleReviewUrl: string | null;
}

/** Lo que guarda la base; la dirección pública del enlace de reseñas la pone el caso de uso. */
export type OrderTrackingRecord = Omit<OrderTracking, 'googleReviewUrl'> & {
  googleReviewQrCode: string | null;
};

export function trackingStateOf(status: OrderStatus): OrderTrackingState {
  if (status === 'PENDING_APPROVAL') return 'REVIEWING';
  if (status === 'REJECTED') return 'REJECTED';
  if (status === 'CANCELLED') return 'CANCELLED';
  return 'ACCEPTED';
}
