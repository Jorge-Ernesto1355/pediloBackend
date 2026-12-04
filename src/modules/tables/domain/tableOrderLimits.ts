/**
 * Límites de pedidos por QR de mesa. ÚNICO lugar donde se definen: el backend los valida
 * siempre y la página del comensal los recibe en POST /public/tables/:token/diner-session.
 */
export const TABLE_ORDER_LIMITS = {
  /**
   * Pedidos esperando aceptación al mismo tiempo por comensal (sesión anónima). Al aceptarse,
   * rechazarse o cancelarse uno, se libera un lugar.
   */
  maxPendingPerDiner: 3,
  /**
   * Pedidos esperando aceptación al mismo tiempo por mesa, sumando a todos sus comensales.
   * Frena a quien abre sesiones nuevas (otro navegador, borrar datos) para saltarse el límite
   * por comensal.
   */
  maxPendingPerTable: 10,
} as const;

/** "Llamar al mesero" / "Pedir la cuenta". */
export const TABLE_CALL_LIMITS = {
  /**
   * Segundos de espera entre llamadas del mismo tipo en una mesa (aunque el mesero ya haya
   * atendido la anterior). Mientras una llamada siga pendiente, volver a llamar no la duplica.
   */
  cooldownSeconds: 60,
} as const;

/** Cambio de mesa del comensal. */
export const TABLE_MOVE_LIMITS = {
  partySize: { min: 1, max: 20 },
  /** Minutos que el comensal sigue viendo la respuesta (aprobada o rechazada) a su solicitud. */
  showDecisionMinutes: 30,
} as const;

/** Cuentas abiertas que se olvidaron al cerrar el restaurante (solo se marcan, nunca se cierran solas). */
export const TABLE_SESSION_LIMITS = {
  /** Horas sin movimiento, con el restaurante cerrado, para marcarla como "cuenta antigua". */
  staleAfterClosedHours: 3,
  /** Horas abierta para marcarla como antigua aunque el restaurante siga abierto. */
  staleMaxHours: 16,
} as const;

/** Vigencia de la sesión anónima del comensal. */
export const DINER_SESSION_LIMITS = {
  /** Sin actividad por este tiempo, la sesión deja de servir (se abre una nueva al volver). */
  idleHours: 3,
  /** Cada uso renueva la vigencia; como mucho una escritura por minuto. */
  touchEverySeconds: 60,
} as const;

/** Motivo con el que se rechazan los pedidos por QR que nadie aceptó antes del cierre. */
export const CLOSED_REJECTION_REASON = 'Restaurante cerrado';
