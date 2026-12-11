import { describe, expect, it } from 'vitest';
import { MAX_ORDER_AGE_MS, MIN_ORDER_AGE_MS, placedAtFromAge } from './placedAt.js';

const now = new Date('2026-12-08T17:00:00.000Z');

describe('placedAtFromAge', () => {
  it('turns the age reported by the dashboard into the time the order was taken', () => {
    expect(placedAtFromAge(String(2 * 60 * 60 * 1000), now)).toEqual(
      new Date('2026-12-08T15:00:00.000Z'),
    );
  });

  it('ignores a normal send (younger than the minimum)', () => {
    expect(placedAtFromAge(String(MIN_ORDER_AGE_MS - 1), now)).toBeUndefined();
    expect(placedAtFromAge(String(MIN_ORDER_AGE_MS), now)).toEqual(
      new Date(now.getTime() - MIN_ORDER_AGE_MS),
    );
  });

  it('ignores ages older than a day and anything that is not a whole number', () => {
    expect(placedAtFromAge(String(MAX_ORDER_AGE_MS + 1), now)).toBeUndefined();
    for (const raw of [undefined, '', '-5000', '1e6', '60000.5', 'abc', '12345678901']) {
      expect(placedAtFromAge(raw, now)).toBeUndefined();
    }
  });
});
