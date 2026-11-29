import { createHash, randomBytes } from 'node:crypto';

/**
 * Llave anónima del comensal: 32 bytes aleatorios (base64url). El navegador la guarda y la
 * manda en el encabezado X-Diner-Session; el servidor solo guarda su SHA-256.
 */
export const DINER_SESSION_HEADER = 'x-diner-session';

export function generateDinerToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDinerToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isWellFormedDinerToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** Pedidos de mesa que ya cuentan para la cuenta (aceptados y no cancelados). */
export const ACCEPTED_TABLE_ORDER_STATUSES = ['PENDING', 'PREPARING', 'READY'] as const;

/** Pedidos que impiden cerrar la cuenta. */
export const OPEN_KITCHEN_STATUSES = ['PENDING', 'PREPARING'] as const;
