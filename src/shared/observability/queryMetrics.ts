import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { RequestHandler } from 'express';

/**
 * Métricas de base de datos por petición, SOLO para medir en desarrollo (QUERY_METRICS=true).
 * Nunca se activa en producción. Cuenta dos cosas:
 * - operations: operaciones de Prisma hechas dentro de la petición (exacto: corre en su contexto).
 * - statements: sentencias SQL que llegaron a Postgres (BEGIN/COMMIT incluidos). Prisma emite
 *   estos eventos fuera del contexto de la petición, así que solo se atribuyen si es la única
 *   petición en curso; si hubo otras a la vez se marca `overlapped` y el número no es confiable.
 */
export const queryMetricsEnabled =
  process.env.QUERY_METRICS === 'true' && process.env.NODE_ENV !== 'production';

type RequestMetrics = {
  operations: number;
  operationMs: number;
  statements: number;
  statementMs: number;
  overlapped: boolean;
  /**
   * Con QUERY_METRICS_SQL=true: cada sentencia (recortada) y su duración. Con
   * QUERY_METRICS_SQL=full: la sentencia completa y sus parámetros, para correr EXPLAIN ANALYZE.
   */
  sql?: string[];
};

const recordSql = process.env.QUERY_METRICS_SQL === 'true' || process.env.QUERY_METRICS_SQL === 'full';
const fullSql = process.env.QUERY_METRICS_SQL === 'full';

const storage = new AsyncLocalStorage<RequestMetrics>();
const active = new Set<RequestMetrics>();

/** Opciones del cliente: con métricas, Prisma emite un evento por sentencia SQL. */
export function prismaClientOptions(): Prisma.PrismaClientOptions | undefined {
  return queryMetricsEnabled ? { log: [{ emit: 'event', level: 'query' }] } : undefined;
}

/** Devuelve el mismo cliente; con métricas, contado por petición. */
export function instrumentPrisma(client: PrismaClient): PrismaClient {
  if (!queryMetricsEnabled) return client;
  (client as PrismaClient<Prisma.PrismaClientOptions, 'query'>).$on('query', (event) => {
    if (active.size === 1) {
      for (const metrics of active) {
        metrics.statements += 1;
        metrics.statementMs += event.duration;
        if (recordSql)
          (metrics.sql ??= []).push(
            fullSql
              ? `${event.duration}ms ${event.query}\n-- params: ${event.params}`
              : `${event.duration}ms ${event.query.slice(0, 220)}`,
          );
      }
    } else {
      for (const metrics of active) metrics.overlapped = true;
    }
  });
  return client.$extends({
    query: {
      async $allOperations({ args, query }) {
        const metrics = storage.getStore();
        const startedAt = performance.now();
        try {
          return await query(args);
        } finally {
          if (metrics) {
            metrics.operations += 1;
            metrics.operationMs += performance.now() - startedAt;
          }
        }
      },
    },
  }) as unknown as PrismaClient;
}

/** Una línea JSON por petición (consola, o QUERY_METRICS_FILE si se define). */
export const queryMetricsMiddleware: RequestHandler = (request, response, next) => {
  if (!queryMetricsEnabled) return next();
  const metrics: RequestMetrics = {
    operations: 0,
    operationMs: 0,
    statements: 0,
    statementMs: 0,
    overlapped: false,
  };
  if (active.size > 0) {
    metrics.overlapped = true;
    for (const other of active) other.overlapped = true;
  }
  active.add(metrics);
  const startedAt = performance.now();
  let logged = false;
  const log = () => {
    if (logged) return;
    logged = true;
    active.delete(metrics);
    const line = JSON.stringify({
      type: 'query-metrics',
      method: request.method,
      route: request.route ? `${request.baseUrl}${request.route.path}` : null,
      path: request.originalUrl.split('?')[0],
      status: response.statusCode,
      durationMs: Math.round(performance.now() - startedAt),
      operations: metrics.operations,
      operationMs: Math.round(metrics.operationMs),
      statements: metrics.statements,
      statementMs: Math.round(metrics.statementMs),
      bytes: Number(response.getHeader('content-length') ?? 0) || null,
      encoding: response.getHeader('content-encoding') ?? null,
      overlapped: metrics.overlapped,
      ...(metrics.sql ? { sql: metrics.sql } : {}),
    });
    if (process.env.QUERY_METRICS_FILE) appendFileSync(process.env.QUERY_METRICS_FILE, `${line}\n`);
    else console.log(line);
  };
  response.once('finish', log);
  response.once('close', log);
  storage.run(metrics, () => next());
};
