import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, ACHIEVEMENT_TRACKS, thresholdsByMetric } from './achievementCatalog.js';

describe('catálogo de logros', () => {
  it('usa llaves únicas que caben en la base', () => {
    const keys = ACHIEVEMENTS.map((achievement) => achievement.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key.length).toBeLessThanOrEqual(60);
  });

  it('da a cada logro un nombre y una descripción propios', () => {
    const titles = ACHIEVEMENTS.map((achievement) => achievement.title);
    expect(new Set(titles).size).toBe(titles.length);
    for (const achievement of ACHIEVEMENTS) {
      expect(achievement.title.trim()).not.toBe('');
      expect(achievement.description.length).toBeGreaterThan(20);
    }
  });

  it('ordena cada escalera de la meta más cercana a la más lejana', () => {
    for (const track of ACHIEVEMENT_TRACKS) {
      if (track.key === 'moments') continue;
      const thresholds = ACHIEVEMENTS.filter((a) => a.track === track.key).map((a) => a.threshold);
      expect(thresholds.length).toBeGreaterThan(0);
      expect([...thresholds].sort((a, b) => a - b)).toEqual(thresholds);
    }
  });

  it('agrupa las metas por métrica', () => {
    const thresholds = thresholdsByMetric();
    expect(thresholds.orders).toEqual([1, 10, 50, 100, 250, 500, 1000, 2500, 5000, 10000]);
    expect(thresholds.weeklyStreak).toEqual([2, 4, 8, 12, 26, 52]);
    expect(thresholds.deliveries).toEqual([1]);
  });
});
