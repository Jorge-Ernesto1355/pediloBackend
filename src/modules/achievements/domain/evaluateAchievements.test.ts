import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_METRICS } from './achievementCatalog.js';
import {
  buildTracks,
  findNewUnlocks,
  pickNextAchievements,
  type MetricProgress,
  type ProgressSnapshot,
} from './evaluateAchievements.js';

const now = new Date('2026-12-02T20:00:00Z');

function snapshot(overrides: Partial<ProgressSnapshot> = {}): ProgressSnapshot {
  const empty = Object.fromEntries(
    ACHIEVEMENT_METRICS.map((metric) => [metric, { current: 0, crossings: new Map() }]),
  ) as unknown as ProgressSnapshot;
  return { ...empty, ...overrides };
}

const progress = (current: number, crossings: [number, string][]): MetricProgress => ({
  current,
  crossings: new Map(crossings.map(([threshold, iso]) => [threshold, new Date(iso)])),
});

describe('findNewUnlocks', () => {
  it('desbloquea con la fecha real en que se cruzó la meta', () => {
    const unlocks = findNewUnlocks(
      snapshot({
        orders: progress(12, [
          [1, '2026-12-01T15:00:00Z'],
          [10, '2026-12-02T19:00:00Z'],
        ]),
      }),
      [],
      now,
    );
    expect(unlocks.map((unlock) => unlock.key)).toEqual(['orders.1', 'orders.10']);
    expect(unlocks[1]).toMatchObject({
      unlockedAt: new Date('2026-12-02T19:00:00Z'),
      retroactive: false,
      seenAt: null,
    });
  });

  it('marca como retroactivos los logros que se cruzaron hace más de 72 horas', () => {
    const [unlock] = findNewUnlocks(
      snapshot({ orders: progress(3, [[1, '2026-06-01T15:00:00Z']]) }),
      [],
      now,
    );
    expect(unlock?.retroactive).toBe(true);
  });

  it('no repite logros guardados', () => {
    const unlocks = findNewUnlocks(
      snapshot({ orders: progress(3, [[1, '2026-12-01T15:00:00Z']]) }),
      [{ key: 'orders.1' }],
      now,
    );
    expect(unlocks).toEqual([]);
  });
});

describe('buildTracks y pickNextAchievements', () => {
  it('muestra el avance de lo pendiente y elige las metas más cercanas', () => {
    const data = snapshot({
      orders: progress(47, [
        [1, '2026-10-01T15:00:00Z'],
        [10, '2026-10-20T15:00:00Z'],
      ]),
      sales: progress(800, []),
      returningCustomers: progress(0, []),
    });
    const unlocked = findNewUnlocks(data, [], now);
    const tracks = buildTracks(data, unlocked);
    const orders = tracks.find((track) => track.key === 'orders');
    expect(orders?.current).toBe(47);
    expect(orders?.achievements[2]).toMatchObject({
      key: 'orders.50',
      unlockedAt: null,
      progress: { current: 47, target: 50 },
    });

    const next = pickNextAchievements(tracks);
    expect(next.map((achievement) => achievement.key)).toEqual([
      'orders.50',
      'sales.1000',
      'returning.1',
    ]);
    expect(next[0]?.unit?.plural).toBe('pedidos');
  });
});
