import { createServer, type Server } from 'node:http';
import express, { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { globalOptionRouter } from './global-option.routes.js';

// Como en app.ts: varios routers comparten `/api/v1/businesses` y se recorren en orden.
describe('router de opciones globales montado junto a otros', () => {
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    const later = Router();
    later.post('/:businessId/customer-discount/preview', (_request, response) => {
      response.json({ discount: null });
    });
    const app = express();
    app.use(express.json());
    app.use('/api/v1/businesses', globalOptionRouter);
    app.use('/api/v1/businesses', later);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('no exige sesión a las rutas públicas montadas después', async () => {
    const response = await fetch(`${baseUrl}/api/v1/businesses/biz-1/customer-discount/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerPhone: '6691234567' }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ discount: null });
  });

  it('sigue exigiendo sesión en sus propias rutas', async () => {
    for (const [method, path] of [
      ['GET', '/global-option-groups'],
      ['POST', '/global-option-groups'],
      ['PATCH', '/global-option-groups/group-1'],
      ['GET', '/products/product-1/global-option-groups'],
    ] as const) {
      const response = await fetch(`${baseUrl}/api/v1/businesses${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });
});
