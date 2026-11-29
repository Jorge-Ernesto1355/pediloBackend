import {
  BLOCK_STRIKE_WINDOW_SECONDS,
  PUBLIC_RATE_RULES,
  REJECTION_RULE,
  TOKEN_MISS_RULE,
  blockSecondsFor,
  type PublicAction,
  type RateRule,
  type RateScope,
} from '../domain/publicRateLimitConfig.js';

/** Huellas de quien hace la petición (nunca la IP ni los tokens en claro). */
export type RateSubject = {
  ip: string;
  /** Huella de la sesión anónima del comensal (si mandó una). */
  diner?: string | null;
  /** Huella del token del QR de la mesa. */
  table?: string | null;
  /** Restaurante dueño del QR (si el token existe). */
  restaurant?: string | null;
  tableId?: string | null;
};

export type BlockRecord = {
  key: string;
  action: string;
  scope: RateScope;
  reason: 'RATE_LIMIT' | 'TOKEN_SCAN' | 'REJECTIONS';
  level: number;
  blockedUntil: Date;
  ipHash: string;
  businessId: string | null;
  tableId: string | null;
};

export interface RateLimitStore {
  /** Bloqueo vigente más largo entre estas llaves. */
  activeBlockUntil(keys: string[], now: Date): Promise<Date | null>;
  /** Suma 1 a cada contador (ventana fija) y devuelve el conteo y el fin de la ventana. */
  hit(
    entries: Array<{ key: string; windowSeconds: number }>,
    now: Date,
  ): Promise<Map<string, { count: number; windowEndsAt: number }>>;
  /** Bloqueos de esta llave desde `since` (para el bloqueo progresivo). */
  strikesSince(key: string, since: Date): Promise<number>;
  /** Fecha del último bloqueo de esta llave (null si nunca). */
  lastBlockAt(key: string): Promise<Date | null>;
  /**
   * Crea el bloqueo y extiende la ventana del contador hasta el fin del bloqueo: el conteo no
   * vuelve a cruzar el límite durante la ráfaga y, al terminar, empieza de cero.
   */
  block(record: BlockRecord, now: Date): Promise<void>;
  /** Pedidos del comensal rechazados por el mesero desde `since` (sin los de "cerrado"). */
  staffRejectionsSince(dinerTokenHash: string, since: Date): Promise<number>;
  cleanup(now: Date, keepBlocksDays: number): Promise<{ buckets: number; blocks: number }>;
}

export type RateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const ALLOWED: RateDecision = { allowed: true };

function subjectId(subject: RateSubject, scope: RateScope): string | null {
  if (scope === 'ip') return subject.ip;
  if (scope === 'diner') return subject.diner ?? null;
  if (scope === 'table') return subject.table ?? null;
  return subject.restaurant ?? null;
}

const bucketKey = (action: string, scope: RateScope, id: string) => `${action}:${scope}:${id}`;
/** Bloqueo que aplica a cualquier acción (escaneo de tokens desde una IP). */
const anyKey = (scope: RateScope, id: string) => `any:${scope}:${id}`;

function secondsUntil(until: number, now: Date) {
  return Math.max(1, Math.ceil((until - now.getTime()) / 1000));
}

/**
 * Limitador por capas de los endpoints públicos de mesa: comensal, mesa, IP y restaurante.
 * 1) Si hay un bloqueo vigente responde con lo que falta. 2) Cuenta la petición en cada capa.
 * 3) Si alguna capa se pasa, bloquea de forma progresiva (o solo hasta que acabe la ventana).
 */
export class PublicRateLimiter {
  constructor(
    private readonly store: RateLimitStore,
    private readonly clock: () => Date = () => new Date(),
    private readonly rules: Record<PublicAction, RateRule[]> = PUBLIC_RATE_RULES,
  ) {}

  async check(action: PublicAction, subject: RateSubject): Promise<RateDecision> {
    const now = this.clock();
    const layers = this.rules[action]
      .map((rule) => ({ rule, id: subjectId(subject, rule.scope) }))
      .filter((layer): layer is { rule: RateRule; id: string } => Boolean(layer.id));

    const blockKeys = [
      ...layers.map(({ rule, id }) => bucketKey(action, rule.scope, id)),
      anyKey('ip', subject.ip),
    ];
    const blockedUntil = await this.store.activeBlockUntil(blockKeys, now);
    if (blockedUntil)
      return { allowed: false, retryAfterSeconds: secondsUntil(blockedUntil.getTime(), now) };

    const counts = await this.store.hit(
      layers.map(({ rule, id }) => ({
        key: bucketKey(action, rule.scope, id),
        windowSeconds: rule.windowSeconds,
      })),
      now,
    );

    let retryAfter = 0;
    for (const { rule, id } of layers) {
      const key = bucketKey(action, rule.scope, id);
      const bucket = counts.get(key);
      if (!bucket || bucket.count <= rule.limit) continue;
      if (!rule.blocks) {
        retryAfter = Math.max(retryAfter, secondsUntil(bucket.windowEndsAt, now));
        continue;
      }
      // Solo la petición que cruza el límite bloquea: una ráfaga simultánea cuenta como una
      // sola falta (si no, un solo ataque escalaría directo a 2 h).
      if (bucket.count === rule.limit + 1) {
        const seconds = await this.blockProgressively(
          key,
          action,
          rule.scope,
          'RATE_LIMIT',
          subject,
          now,
        );
        retryAfter = Math.max(retryAfter, seconds);
        continue;
      }
      const until = await this.store.activeBlockUntil([key], now);
      retryAfter = Math.max(
        retryAfter,
        secondsUntil(until ? until.getTime() : bucket.windowEndsAt, now),
      );
    }
    return retryAfter > 0 ? { allowed: false, retryAfterSeconds: retryAfter } : ALLOWED;
  }

  /**
   * Token de QR que no existe: cuenta por IP; pasado el límite, esa IP queda bloqueada para
   * todas las acciones públicas de mesa (bloqueo progresivo).
   */
  async recordTokenMiss(subject: RateSubject): Promise<RateDecision> {
    const now = this.clock();
    const key = bucketKey('miss', 'ip', subject.ip);
    const counts = await this.store.hit(
      [{ key, windowSeconds: TOKEN_MISS_RULE.windowSeconds }],
      now,
    );
    const bucket = counts.get(key);
    if (!bucket || bucket.count <= TOKEN_MISS_RULE.limit) return ALLOWED;
    const seconds = await this.blockProgressively(
      anyKey('ip', subject.ip),
      'any',
      'ip',
      'TOKEN_SCAN',
      subject,
      now,
    );
    return { allowed: false, retryAfterSeconds: seconds };
  }

  /**
   * Rechazos acumulados: 3 pedidos rechazados por el mesero en 60 min (desde el último bloqueo)
   * bloquean al comensal para enviar pedidos.
   */
  async checkRejections(subject: RateSubject): Promise<RateDecision> {
    if (!subject.diner) return ALLOWED;
    const now = this.clock();
    const key = bucketKey('order', 'diner', subject.diner);
    const windowStart = now.getTime() - REJECTION_RULE.windowSeconds * 1000;
    const lastBlock = await this.store.lastBlockAt(key);
    const since = new Date(Math.max(windowStart, lastBlock ? lastBlock.getTime() : 0));
    const rejections = await this.store.staffRejectionsSince(subject.diner, since);
    if (rejections < REJECTION_RULE.limit) return ALLOWED;
    const seconds = await this.blockProgressively(
      key,
      'order',
      'diner',
      'REJECTIONS',
      subject,
      now,
    );
    return { allowed: false, retryAfterSeconds: seconds };
  }

  cleanup(keepBlocksDays: number) {
    return this.store.cleanup(this.clock(), keepBlocksDays);
  }

  private async blockProgressively(
    key: string,
    action: string,
    scope: RateScope,
    reason: BlockRecord['reason'],
    subject: RateSubject,
    now: Date,
  ): Promise<number> {
    const strikes = await this.store.strikesSince(
      key,
      new Date(now.getTime() - BLOCK_STRIKE_WINDOW_SECONDS * 1000),
    );
    const seconds = blockSecondsFor(strikes);
    await this.store.block(
      {
        key,
        action,
        scope,
        reason,
        level: Math.min(strikes + 1, 3),
        blockedUntil: new Date(now.getTime() + seconds * 1000),
        ipHash: subject.ip,
        businessId: subject.restaurant ?? null,
        tableId: subject.tableId ?? null,
      },
      now,
    );
    return seconds;
  }
}
