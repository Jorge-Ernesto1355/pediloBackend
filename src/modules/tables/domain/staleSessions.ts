import { TABLE_SESSION_LIMITS } from './tableOrderLimits.js';

const HOUR = 60 * 60_000;

/**
 * "Cuenta antigua sin cerrar": abierta mucho tiempo después del cierre (sin movimiento por
 * `staleAfterClosedHours` con el restaurante cerrado) o abierta más de `staleMaxHours` en total.
 * Solo es un aviso para el mesero: la cuenta NUNCA se cierra sola (puede tener algo por cobrar).
 */
export function isStaleSession(
  session: { openedAt: Date; lastActivityAt: Date },
  restaurantOpen: boolean,
  now: Date,
): boolean {
  if (now.getTime() - session.openedAt.getTime() >= TABLE_SESSION_LIMITS.staleMaxHours * HOUR)
    return true;
  return (
    !restaurantOpen &&
    now.getTime() - session.lastActivityAt.getTime() >=
      TABLE_SESSION_LIMITS.staleAfterClosedHours * HOUR
  );
}
