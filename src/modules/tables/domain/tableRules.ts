import { randomBytes } from 'node:crypto';

/**
 * Límites de las mesas (definidos con el dueño del producto). Los CHECK de la migración
 * (número 1–999, capacidad 1–20) deben coincidir con estos valores.
 */
export const TABLE_LIMITS = {
  number: { min: 1, max: 999 },
  capacity: { min: 1, max: 20 },
  /** Mesas activas por restaurante. */
  maxActiveTables: 50,
  /** Mesas que se pueden crear de una sola vez. */
  maxBatch: 20,
  /** Capacidad sugerida al crear mesas. */
  defaultCapacity: 4,
} as const;

/** Token del QR de una mesa: 32 bytes aleatorios en base64url (43 caracteres). */
export function generateTableQrToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Forma válida de un token de mesa; evita consultar la base con basura. */
export function isWellFormedTableToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** Números de una creación en lote, de `from` a `to` (ambos incluidos). */
export function batchNumbers(from: number, to: number): number[] {
  const numbers: number[] = [];
  for (let value = from; value <= to; value += 1) numbers.push(value);
  return numbers;
}
