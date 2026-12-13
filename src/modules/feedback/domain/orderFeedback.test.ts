import { describe, expect, it } from 'vitest';
import { canRateOrder, FEEDBACK_WINDOW_MS, isOrderFinished } from './orderFeedback.js';

const now = new Date('2026-12-09T20:00:00.000Z');
const base = { createdAt: new Date('2026-12-09T19:00:00.000Z'), hasFeedback: false };

describe('order feedback rules', () => {
  it('treats delivery orders as finished only when delivered', () => {
    expect(isOrderFinished({ status: 'OUT_FOR_DELIVERY', fulfillmentType: 'DELIVERY' })).toBe(false);
    expect(isOrderFinished({ status: 'DELIVERED', fulfillmentType: 'DELIVERY' })).toBe(true);
  });

  it('treats pickup and dine-in orders as finished when ready', () => {
    expect(isOrderFinished({ status: 'PREPARING', fulfillmentType: 'PICKUP' })).toBe(false);
    expect(isOrderFinished({ status: 'READY', fulfillmentType: 'PICKUP' })).toBe(true);
    expect(isOrderFinished({ status: 'READY', fulfillmentType: 'DINE_IN' })).toBe(true);
  });

  it('allows one rating per finished order inside the window', () => {
    const ready = { ...base, status: 'READY', fulfillmentType: 'PICKUP' };
    expect(canRateOrder(ready, now)).toBe(true);
    expect(canRateOrder({ ...ready, hasFeedback: true }, now)).toBe(false);
    expect(canRateOrder({ ...ready, status: 'CANCELLED' }, now)).toBe(false);
    const late = new Date(base.createdAt.getTime() + FEEDBACK_WINDOW_MS + 1);
    expect(canRateOrder(ready, late)).toBe(false);
  });
});
