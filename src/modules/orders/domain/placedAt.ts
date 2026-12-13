/**
 * Pedido tomado (o movido de etapa, o entregado) sin internet en el panel: el navegador manda
 * cuánto lleva esperando (medido con su propio reloj, así un reloj mal puesto no importa) y aquí
 * se convierte en la hora en que pasó. Lo que no tiene sentido se ignora y queda con la hora en
 * que llegó.
 */

/** Menos que esto es un envío normal: no cambia nada. */
export const MIN_ORDER_AGE_MS = 30_000;
/** Más viejo que esto no se cree: se guarda con la hora de llegada. */
export const MAX_ORDER_AGE_MS = 24 * 60 * 60 * 1000;

export function placedAtFromAge(rawAge: string | undefined, now: Date): Date | undefined {
  if (!rawAge || !/^\d{1,9}$/.test(rawAge)) return undefined;
  const age = Number(rawAge);
  if (age < MIN_ORDER_AGE_MS || age > MAX_ORDER_AGE_MS) return undefined;
  return new Date(now.getTime() - age);
}
