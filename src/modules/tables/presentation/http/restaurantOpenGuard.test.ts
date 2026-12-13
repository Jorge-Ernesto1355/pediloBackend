import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import type { OrderingHoursView } from '@/modules/hours/application/useCases/hoursUseCases.js';
import type { OrderingStatus } from '@/modules/hours/domain/openingHours.js';
import { isStaleSession } from '../../domain/staleSessions.js';
import { RejectPendingWhenClosed } from '../../application/useCases/closingUseCases.js';
import { requireRestaurantOpen, requirementFor } from './restaurantOpenGuard.js';

const NEXT_OPEN = new Date('2026-11-25T16:00:00.000Z');

function view(status: Partial<OrderingStatus>, message: string | null = null): OrderingHoursView {
  return {
    // El switch del menú público no cuenta para las mesas.
    publicMenuEnabled: false,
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

const OPEN = view({});
const LAST_ORDER = view(
  { open: true, acceptingOrders: false, reason: 'LAST_ORDER_PASSED', nextOpenAt: NEXT_OPEN },
  'Ya no estamos recibiendo pedidos por hoy. Abrimos mañana a las 9:00 am.',
);
const CLOSED = view(
  { open: false, acceptingOrders: false, reason: 'OUTSIDE_HOURS', nextOpenAt: NEXT_OPEN },
  'Cerrado. Abrimos mañana a las 9:00 am.',
);

async function run(method: string, path: string, status: OrderingHoursView | null) {
  const guard = requireRestaurantOpen({
    businessIdForToken: async (token) => (token === 'missing' ? null : 'business-1'),
    statusFor: async () => status,
  });
  const json = vi.fn();
  const response = {
    setHeader: vi.fn(),
    status: vi.fn(() => ({ json })),
  } as unknown as Response;
  const outcome = await new Promise<'next' | 'blocked'>((resolve) => {
    json.mockImplementation(() => resolve('blocked'));
    const next: NextFunction = (error?: unknown) => {
      if (error) throw error;
      resolve('next');
    };
    guard({ method, path, params: { token: 'qr-token' } } as unknown as Request, response, next);
  });
  return { outcome, response, json };
}

describe('Guardia "restaurante abierto" (endpoints públicos de mesa)', () => {
  it('bloquea por defecto toda escritura, salvo abrir la sesión y deshacer algo propio', () => {
    expect(requirementFor('GET', '/')).toBe('none');
    expect(requirementFor('GET', '/orders')).toBe('none');
    expect(requirementFor('GET', '/move-options')).toBe('none');
    expect(requirementFor('POST', '/diner-session')).toBe('none');
    expect(requirementFor('POST', '/orders/abc/cancel')).toBe('none');
    expect(requirementFor('POST', '/move-requests/abc/cancel')).toBe('none');
    expect(requirementFor('POST', '/orders')).toBe('orders');
    expect(requirementFor('POST', '/calls')).toBe('open');
    expect(requirementFor('POST', '/move')).toBe('open');
    // Un endpoint nuevo queda protegido sin tocar el guardia.
    expect(requirementFor('POST', '/algo-nuevo')).toBe('open');
    expect(requirementFor('DELETE', '/orders/abc')).toBe('open');
  });

  it('con el restaurante cerrado responde 409 RESTAURANT_CLOSED con mensaje y siguiente apertura', async () => {
    for (const path of ['/orders', '/calls', '/move']) {
      const { outcome, response, json } = await run('POST', path, CLOSED);
      expect(outcome).toBe('blocked');
      expect(response.status).toHaveBeenCalledWith(409);
      expect(json).toHaveBeenCalledWith({
        error: {
          code: 'RESTAURANT_CLOSED',
          message: 'Cerrado. Abrimos mañana a las 9:00 am.',
          details: { nextOpenAt: NEXT_OPEN.toISOString() },
        },
      });
    }
    expect((await run('POST', '/diner-session', CLOSED)).outcome).toBe('next');
    expect((await run('POST', '/orders/o1/cancel', CLOSED)).outcome).toBe('next');
  });

  it('pasada la última orden bloquea pedidos nuevos pero deja llamar al mesero y pedir la cuenta', async () => {
    expect((await run('POST', '/orders', LAST_ORDER)).outcome).toBe('blocked');
    expect((await run('POST', '/calls', LAST_ORDER)).outcome).toBe('next');
    expect((await run('POST', '/move', LAST_ORDER)).outcome).toBe('next');
  });

  it('abierto o sin horario deja pasar todo', async () => {
    expect((await run('POST', '/orders', OPEN)).outcome).toBe('next');
    expect((await run('POST', '/orders', null)).outcome).toBe('next');
  });
});

describe('Cuenta antigua sin cerrar', () => {
  const now = new Date('2026-11-25T12:00:00.000Z');
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

  it('se marca si el restaurante cerró y la cuenta lleva 3 h sin movimiento', () => {
    const session = { openedAt: hoursAgo(5), lastActivityAt: hoursAgo(3) };
    expect(isStaleSession(session, false, now)).toBe(true);
    expect(isStaleSession(session, true, now)).toBe(false);
    expect(isStaleSession({ ...session, lastActivityAt: hoursAgo(2) }, false, now)).toBe(false);
  });

  it('se marca si lleva 16 h abierta aunque el restaurante siga abierto', () => {
    expect(isStaleSession({ openedAt: hoursAgo(16), lastActivityAt: hoursAgo(0) }, true, now)).toBe(
      true,
    );
  });
});

describe('Rechazo de pendientes al cerrar', () => {
  function setup(status: OrderingHoursView | null) {
    const rejectPendingApprovals = vi.fn(async () => [{ id: 'o1' }]);
    const tablesUpdated = vi.fn();
    const closing = new RejectPendingWhenClosed(
      {
        rejectPendingApprovals,
        businessesWithPendingApprovals: async () => ['business-1', 'business-2'],
      } as never,
      { statusFor: async () => status },
      { tablesUpdated },
      () => new Date('2026-11-25T12:00:00.000Z'),
    );
    return { closing, rejectPendingApprovals, tablesUpdated };
  }

  it('cerrado: rechaza con motivo "Restaurante cerrado" y avisa al panel', async () => {
    const { closing, rejectPendingApprovals, tablesUpdated } = setup(CLOSED);
    expect(await closing.forBusiness('business-1')).toBe(1);
    expect(rejectPendingApprovals).toHaveBeenCalledWith(
      'business-1',
      'Restaurante cerrado',
      new Date('2026-11-25T12:00:00.000Z'),
    );
    expect(tablesUpdated).toHaveBeenCalledWith('business-1', 'closed', []);
    expect(await closing.sweep()).toBe(2);
  });

  it('abierto, pasada la última orden o sin horario: no toca nada', async () => {
    for (const status of [OPEN, LAST_ORDER, null]) {
      const { closing, rejectPendingApprovals } = setup(status);
      expect(await closing.forBusiness('business-1')).toBe(0);
      expect(rejectPendingApprovals).not.toHaveBeenCalled();
    }
  });
});
