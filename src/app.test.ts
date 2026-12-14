import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { CORS_PREFLIGHT_MAX_AGE_SECONDS, createApp } from './app.js';
import { env, trustedOrigins } from './shared/config/env.js';

describe('application bootstrap', () => {
  it('creates an Express application', () => {
    expect(typeof createApp().listen).toBe('function');
  });

  it('trusts the Render proxy hop only outside local development', () => {
    expect(createApp().get('trust proxy')).toBe(env.PEDILO_ENV === 'local' ? false : 1);
  });

  it('lets browsers reuse the CORS preflight for ten minutes', async () => {
    const server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/businesses/orders/o-1/status`, {
        method: 'OPTIONS',
        headers: {
          origin: trustedOrigins[0]!,
          'access-control-request-method': 'PATCH',
          'access-control-request-headers': 'content-type',
        },
      });
      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-max-age')).toBe(
        String(CORS_PREFLIGHT_MAX_AGE_SECONDS),
      );
      expect(response.headers.get('access-control-allow-origin')).toBe(trustedOrigins[0]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
