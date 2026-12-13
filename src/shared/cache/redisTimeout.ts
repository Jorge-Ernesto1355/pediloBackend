export const REDIS_COMMAND_TIMEOUT_MS = 250;

/**
 * Redis is an optimisation, never a dependency: a slow or failing command resolves to the
 * fallback so the request continues against PostgreSQL.
 */
export function withRedisTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), REDIS_COMMAND_TIMEOUT_MS);
    timer.unref?.();
  });
  return Promise.race([promise.catch(() => fallback), timeout]).finally(() => clearTimeout(timer));
}
