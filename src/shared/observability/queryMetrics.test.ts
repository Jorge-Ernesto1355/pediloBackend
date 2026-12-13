import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  instrumentPrisma,
  prismaClientOptions,
  queryMetricsEnabled,
  queryMetricsMiddleware,
} from './queryMetrics.js';

describe('queryMetrics (solo desarrollo)', () => {
  it('apagado por omisión: el cliente y las peticiones quedan intactos', () => {
    expect(queryMetricsEnabled).toBe(false);
    expect(prismaClientOptions()).toBeUndefined();
    const client = { $on: vi.fn(), $extends: vi.fn() } as unknown as PrismaClient;
    expect(instrumentPrisma(client)).toBe(client);
    expect(client.$on).not.toHaveBeenCalled();

    const next = vi.fn();
    queryMetricsMiddleware({} as never, {} as never, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
