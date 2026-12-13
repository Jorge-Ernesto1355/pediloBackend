import { randomBytes } from 'node:crypto';

/**
 * Ids para guardar en lote las filas de un pedido (productos, opciones). Como los de Prisma
 * (`cuid`), empiezan por la hora; después llevan su posición, así que ordenados por id quedan
 * en el orden en que se generaron. La parte al azar evita choques entre pedidos del mismo
 * milisegundo.
 */
export function orderedIds(count: number, now = Date.now()): string[] {
  if (count <= 0) return [];
  const time = now.toString(36).padStart(8, '0');
  const salt = randomBytes(6).toString('hex');
  return Array.from(
    { length: count },
    (_, index) => `c${time}${index.toString(36).padStart(4, '0')}${salt}`,
  );
}
