import { describe, expect, it } from 'vitest';
import { trackingStateOf } from './orderTracking.js';

describe('trackingStateOf', () => {
  it('keeps the customer waiting only while the restaurant has not answered', () => {
    expect(trackingStateOf('PENDING_APPROVAL')).toBe('REVIEWING');
    expect(trackingStateOf('REJECTED')).toBe('REJECTED');
    expect(trackingStateOf('CANCELLED')).toBe('CANCELLED');
  });

  it('treats every kitchen stage as accepted (never "preparing" before accepting)', () => {
    for (const status of [
      'PENDING',
      'PREPARING',
      'READY',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ] as const)
      expect(trackingStateOf(status)).toBe('ACCEPTED');
  });
});
