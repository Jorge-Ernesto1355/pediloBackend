import { createHmac } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type { PublicAction } from '../domain/publicRateLimitConfig.js';
import type {
  PublicRateLimiter,
  RateDecision,
  RateSubject,
} from '../application/PublicRateLimiter.js';

/**
 * Huella de la IP: HMAC con un secreto del servidor (no se puede revertir con una tabla de IPs).
 * La IP sale de `request.ip`, que respeta `trust proxy` (1 salto fuera de local: el balanceador
 * de la plataforma); nunca se lee X-Forwarded-For a mano, porque el cliente lo puede falsificar.
 */
export function ipFingerprint(ip: string | undefined, secret: string): string {
  return createHmac('sha256', secret)
    .update(ip ?? 'unknown')
    .digest('base64url')
    .slice(0, 32);
}

/** Qué límites aplican a cada endpoint público de mesa (relativo a /tables/:token). */
export function publicActionFor(method: string, path: string): PublicAction {
  if (method === 'GET' || method === 'HEAD')
    return /^\/move-options\/?$/.test(path) ? 'move' : 'read';
  if (/^\/diner-session\/?$/.test(path)) return 'session';
  if (/^\/orders\/?$/.test(path)) return 'order';
  if (/^\/(orders|move-requests)\/[^/]+\/cancel\/?$/.test(path)) return 'cancel';
  if (/^\/calls\/?$/.test(path)) return 'call';
  if (/^\/move\/?$/.test(path)) return 'move';
  // Endpoint nuevo sin clasificar: el límite más estricto de escritura.
  return 'order';
}

export function sendRateLimited(
  response: Response,
  decision: Extract<RateDecision, { allowed: false }>,
) {
  response.setHeader('Retry-After', String(decision.retryAfterSeconds));
  response.setHeader('Cache-Control', 'no-store');
  response.status(429).json({
    error: {
      code: 'RATE_LIMITED',
      message: 'Demasiados intentos. Espera un momento y vuelve a intentarlo.',
      details: { retryAfterSeconds: decision.retryAfterSeconds },
    },
  });
}

export type PublicTableLookup = { businessId: string; tableId: string } | null;

/**
 * Limitador por capas para /public/tables/:token/*. Se monta antes del guardia de horario y de
 * los controladores. Si el limitador falla (p. ej. la base no responde) deja pasar la petición
 * y lo registra: los máximos de negocio (3 pendientes, una llamada pendiente…) siguen
 * garantizados por la base de datos.
 */
export function publicTableRateLimit(deps: {
  limiter: PublicRateLimiter;
  secret: string;
  hashToken: (token: string) => string;
  /** Busca la mesa del QR una sola vez; el resultado queda en response.locals.publicTable. */
  findTable: (qrToken: string) => Promise<PublicTableLookup>;
}): RequestHandler {
  return (request: Request, response, next) => {
    const token = request.params.token;
    if (typeof token !== 'string' || !token) return next();
    const dinerHeader = request.get('X-Diner-Session');
    const subject: RateSubject = {
      ip: ipFingerprint(request.ip, deps.secret),
      table: deps.hashToken(token).slice(0, 32),
      diner: dinerHeader ? deps.hashToken(dinerHeader) : null,
    };
    const action = publicActionFor(request.method, request.path);

    (async () => {
      const table = await deps.findTable(token);
      response.locals.publicTable = table;
      if (!table) {
        // Token que no existe: cuenta para el límite contra escaneo de tokens.
        const decision = await deps.limiter.recordTokenMiss(subject);
        return decision.allowed ? null : decision;
      }
      subject.restaurant = table.businessId;
      subject.tableId = table.tableId;
      const decision = await deps.limiter.check(action, subject);
      if (!decision.allowed) return decision;
      if (action === 'order') {
        const rejections = await deps.limiter.checkRejections(subject);
        if (!rejections.allowed) return rejections;
      }
      return null;
    })()
      .then((blocked) => {
        if (blocked) return sendRateLimited(response, blocked);
        next();
      })
      .catch((error: unknown) => {
        console.error(
          JSON.stringify({
            type: 'public_rate_limit_error',
            error: error instanceof Error ? { name: error.name } : { name: 'UnknownError' },
          }),
        );
        next();
      });
  };
}
