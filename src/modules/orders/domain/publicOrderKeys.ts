import { createHmac } from 'node:crypto';
import { hashToken } from '@/modules/delivery/domain/deliveryTokens.js';

/**
 * Pedido del menú público con llave de idempotencia (la genera el navegador del cliente, al
 * azar). Con ella el envío se puede reintentar sin duplicar el pedido, y un reintento que
 * encuentra el pedido ya guardado puede devolver de nuevo el token de seguimiento:
 *
 * - En la base se guarda solo el hash de la llave, nunca la llave.
 * - El token de seguimiento se deriva de la llave. La base guarda su hash (como siempre), así
 *   que quien solo lea la base no puede reconstruir ni la llave ni el token.
 */
export const PUBLIC_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function storedPublicIdempotencyKey(key: string): string {
  return `pub_${hashToken(key)}`;
}

/** Mismo formato que `generateToken()` (32 bytes en base64url). */
export function publicTrackingTokenFor(key: string): string {
  return createHmac('sha256', key).update('pedilo:public-order-tracking').digest('base64url');
}
