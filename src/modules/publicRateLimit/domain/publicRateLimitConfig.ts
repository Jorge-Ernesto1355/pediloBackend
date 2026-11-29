/**
 * ÚNICO lugar de configuración del limitador de los endpoints públicos de mesa (QR).
 *
 * Capas: comensal (sesión anónima), mesa (huella del QR), IP (huella) y restaurante. Ventanas
 * fijas guardadas en PostgreSQL, así que el límite se respeta entre reinicios y entre varias
 * instancias del servidor.
 *
 * Criterio de los números: todo el restaurante suele compartir la IP del WiFi, así que la IP es
 * solo una red de seguridad contra bots (holgada). Lo estricto va por comensal y por mesa.
 */

export type RateScope = 'diner' | 'table' | 'ip' | 'restaurant';

export type PublicAction = 'read' | 'session' | 'order' | 'cancel' | 'call' | 'move';

export type RateRule = {
  scope: RateScope;
  limit: number;
  windowSeconds: number;
  /**
   * Si al pasarse se aplica un bloqueo progresivo (5 min → 30 min → 2 h). Las lecturas no
   * bloquean: solo responden 429 hasta que termina la ventana.
   */
  blocks: boolean;
};

const MINUTE = 60;

export const PUBLIC_RATE_RULES: Record<PublicAction, RateRule[]> = {
  /** Página de la mesa y estado de pedidos (se consulta cada 5 s por comensal). */
  read: [
    { scope: 'diner', limit: 60, windowSeconds: MINUTE, blocks: false },
    { scope: 'ip', limit: 1200, windowSeconds: MINUTE, blocks: false },
  ],
  /** Abrir la página (sesión anónima): abrir sesiones nuevas no esquiva los límites. */
  session: [
    { scope: 'table', limit: 40, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'ip', limit: 600, windowSeconds: 10 * MINUTE, blocks: true },
  ],
  /** Enviar pedidos. Además del máximo de 3 pendientes por comensal (en la base de datos). */
  order: [
    { scope: 'diner', limit: 10, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'table', limit: 30, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'ip', limit: 120, windowSeconds: MINUTE, blocks: true },
    { scope: 'restaurant', limit: 600, windowSeconds: 10 * MINUTE, blocks: false },
  ],
  /** Cancelar pedidos propios o solicitudes de cambio. */
  cancel: [
    { scope: 'diner', limit: 20, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'ip', limit: 120, windowSeconds: MINUTE, blocks: true },
  ],
  /**
   * Llamar al mesero / pedir la cuenta. Además de la espera de 60 s por tipo y mesa
   * (TABLE_CALL_LIMITS) y de no duplicar una llamada pendiente.
   */
  call: [
    { scope: 'diner', limit: 6, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'table', limit: 10, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'ip', limit: 60, windowSeconds: MINUTE, blocks: true },
  ],
  /** Mesas disponibles y cambios de mesa. */
  move: [
    { scope: 'diner', limit: 10, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'table', limit: 20, windowSeconds: 10 * MINUTE, blocks: true },
    { scope: 'ip', limit: 120, windowSeconds: MINUTE, blocks: true },
  ],
};

/** Bloqueo progresivo: 1.ª vez 5 min, 2.ª 30 min, 3.ª y siguientes 2 h (en 24 h). */
export const BLOCK_ESCALATION_SECONDS = [5 * MINUTE, 30 * MINUTE, 120 * MINUTE] as const;
export const BLOCK_STRIKE_WINDOW_SECONDS = 24 * 60 * MINUTE;

/**
 * Fuerza bruta sobre tokens de QR: consultas con un token que no existe, por IP. Los tokens
 * tienen 256 bits (adivinarlos es inviable), pero así se corta el escaneo masivo temprano.
 */
export const TOKEN_MISS_RULE: RateRule = {
  scope: 'ip',
  limit: 20,
  windowSeconds: 10 * MINUTE,
  blocks: true,
};

/**
 * Rechazos acumulados: si el mesero rechaza 3 pedidos del mismo comensal en 60 min, ese
 * comensal no puede enviar pedidos por un tiempo (con el mismo bloqueo progresivo).
 * Los rechazos automáticos por "Restaurante cerrado" no cuentan.
 */
export const REJECTION_RULE = { limit: 3, windowSeconds: 60 * MINUTE } as const;

/** Limpieza periódica de contadores vencidos y del registro de bloqueos. */
export const RATE_LIMIT_CLEANUP = {
  intervalMs: 10 * 60_000,
  /** Registro de bloqueos que se conserva para revisar abusos. */
  keepBlocksDays: 30,
} as const;

export function blockSecondsFor(previousStrikes: number): number {
  const index = Math.min(previousStrikes, BLOCK_ESCALATION_SECONDS.length - 1);
  return BLOCK_ESCALATION_SECONDS[index]!;
}
