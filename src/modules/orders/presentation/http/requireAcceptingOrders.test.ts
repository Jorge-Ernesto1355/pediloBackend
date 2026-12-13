import { createServer, type Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrderingHoursView } from '@/modules/hours/application/useCases/hoursUseCases.js';
import type { OrderingStatus } from '@/modules/hours/domain/openingHours.js';
import { PublicOrderingController } from '@/modules/hours/presentation/http/PublicOrderingController.js';
import { requireAcceptingOrders } from './requireAcceptingOrders.js';

const NEXT_OPEN = new Date('2026-11-25T16:00:00.000Z');

function view(
  status: Partial<OrderingStatus>,
  message: string | null = null,
  publicMenuEnabled = true,
): OrderingHoursView {
  return {
    publicMenuEnabled,
    timezone: 'America/Mazatlan',
    week: null,
    lastOrderMinutes: 0,
    manualClosed: false,
    closedUntil: null,
    message,
    status: {
      open: true,
      acceptingOrders: true,
      reason: 'OPEN',
      closesAt: null,
      ordersUntil: null,
      nextOpenAt: null,
      ...status,
    },
  };
}

const views: Record<string, OrderingHoursView> = {
  open: view({}),
  closed: view(
    { open: false, acceptingOrders: false, reason: 'OUTSIDE_HOURS', nextOpenAt: NEXT_OPEN },
    'Cerrado. Abrimos mañana a las 9:00 am.',
  ),
  // Dentro de horario, pero el dueño apagó el menú público.
  paused: view({}, null, false),
};
const statusFor = async (id: string) => views[id] ?? null;
const create = vi.fn((_request, response) => response.status(201).json({ ok: true }));

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.post('/businesses/:businessId/orders', requireAcceptingOrders(statusFor), create);
  app.get(
    '/public/businesses/:businessId/ordering',
    new PublicOrderingController({ statusFor }).show,
  );
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('POST /businesses/:businessId/orders con el restaurante cerrado', () => {
  it('responde 409 RESTAURANT_CLOSED con el DTO y no crea el pedido', async () => {
    create.mockClear();
    const response = await fetch(`${baseUrl}/businesses/closed/orders`, { method: 'POST' });
    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: {
        code: 'RESTAURANT_CLOSED',
        message: 'Cerrado. Abrimos mañana a las 9:00 am.',
        ordering: {
          acceptingOrders: false,
          open: false,
          reason: 'OUTSIDE_HOURS',
          message: 'Cerrado. Abrimos mañana a las 9:00 am.',
          closesAt: null,
          ordersUntil: null,
          nextOpenAt: NEXT_OPEN.toISOString(),
        },
      },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('abierto o negocio sin horario deja pasar al controlador', async () => {
    create.mockClear();
    for (const id of ['open', 'unknown']) {
      const response = await fetch(`${baseUrl}/businesses/${id}/orders`, { method: 'POST' });
      expect(response.status).toBe(201);
    }
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('menú público apagado por el dueño', () => {
  it('rechaza el pedido con RESTAURANT_CLOSED y reason MENU_DISABLED aunque esté en horario', async () => {
    create.mockClear();
    const response = await fetch(`${baseUrl}/businesses/paused/orders`, { method: 'POST' });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toMatchObject({
      code: 'RESTAURANT_CLOSED',
      message: 'Por ahora no estamos recibiendo pedidos en línea.',
      ordering: { acceptingOrders: false, open: true, reason: 'MENU_DISABLED', nextOpenAt: null },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('el estado público lo reporta como MENU_DISABLED', async () => {
    const response = await fetch(`${baseUrl}/public/businesses/paused/ordering`);
    expect((await response.json()).ordering).toMatchObject({
      acceptingOrders: false,
      reason: 'MENU_DISABLED',
      message: 'Por ahora no estamos recibiendo pedidos en línea.',
    });
  });
});

describe('GET /public/businesses/:businessId/ordering', () => {
  it('devuelve el DTO sin caché', async () => {
    const response = await fetch(`${baseUrl}/public/businesses/closed/ordering`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body.ordering).toMatchObject({
      acceptingOrders: false,
      reason: 'OUTSIDE_HOURS',
      nextOpenAt: NEXT_OPEN.toISOString(),
    });
  });

  it('negocio desconocido: 404 también sin caché', async () => {
    const response = await fetch(`${baseUrl}/public/businesses/nope/ordering`);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
