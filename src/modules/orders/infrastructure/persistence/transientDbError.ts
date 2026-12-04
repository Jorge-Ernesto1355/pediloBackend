import { Prisma } from '@prisma/client';

/**
 * Fallas de la base de datos que se resuelven solas al volver a intentar: choque entre
 * transacciones, conexión caída o saturada, transacción vencida. Un error de datos (llave
 * duplicada, producto inexistente) no está aquí: repetirlo daría lo mismo.
 */
const TRANSIENT_PRISMA_CODES = new Set([
  'P1001', // no se pudo llegar a la base de datos
  'P1002', // la base de datos tardó en responder
  'P1008', // la operación se pasó del tiempo
  'P1017', // el servidor cerró la conexión
  'P2024', // no hubo conexión libre en el pool a tiempo
  'P2028', // error de la API de transacciones (p. ej. se venció la transacción)
  'P2034', // choque de escritura o deadlock: hay que repetir la transacción
]);

export function isTransientDbError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return TRANSIENT_PRISMA_CODES.has(error.code);
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return error.errorCode ? TRANSIENT_PRISMA_CODES.has(error.errorCode) : false;
  }
  return false;
}

/** Reintentos internos al crear un pedido (además del primer intento). */
export const ORDER_CREATE_DB_RETRIES = 2;

/** Espera corta y creciente entre reintentos: 120 ms, 360 ms. */
export function orderCreateRetryDelayMs(attempt: number): number {
  return 120 * 3 ** attempt;
}
