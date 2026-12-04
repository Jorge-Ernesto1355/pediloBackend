import { describe, expect, it } from 'vitest';
import { computeWeeklyStreak } from './weeklyStreak.js';

const at = (iso: string) => new Date(iso);

describe('computeWeeklyStreak', () => {
  it('cuenta semanas seguidas y fecha cuándo se cruzó cada meta', () => {
    const streak = computeWeeklyStreak(
      [
        { weekStart: '2026-10-05', firstOrderAt: at('2026-10-06T18:00:00Z') },
        { weekStart: '2026-10-12', firstOrderAt: at('2026-10-13T18:00:00Z') },
        { weekStart: '2026-10-19', firstOrderAt: at('2026-10-20T18:00:00Z') },
        { weekStart: '2026-10-26', firstOrderAt: at('2026-10-29T18:00:00Z') },
      ],
      '2026-10-26',
      [2, 4, 8],
    );
    expect(streak).toMatchObject({ current: 4, longest: 4, activeThisWeek: true });
    expect(streak.crossings.get(2)).toEqual(at('2026-10-13T18:00:00Z'));
    expect(streak.crossings.get(4)).toEqual(at('2026-10-29T18:00:00Z'));
    expect(streak.crossings.has(8)).toBe(false);
  });

  it('no rompe la racha mientras la semana en curso todavía no tiene pedidos', () => {
    const streak = computeWeeklyStreak(
      [
        { weekStart: '2026-11-16', firstOrderAt: at('2026-11-17T18:00:00Z') },
        { weekStart: '2026-11-23', firstOrderAt: at('2026-11-24T18:00:00Z') },
      ],
      '2026-11-30',
      [2],
    );
    expect(streak).toMatchObject({ current: 2, longest: 2, activeThisWeek: false });
  });

  it('reinicia la racha cuando falta una semana completa, pero conserva la más larga', () => {
    const streak = computeWeeklyStreak(
      [
        { weekStart: '2026-09-07', firstOrderAt: at('2026-09-08T18:00:00Z') },
        { weekStart: '2026-09-14', firstOrderAt: at('2026-09-15T18:00:00Z') },
        { weekStart: '2026-09-21', firstOrderAt: at('2026-09-22T18:00:00Z') },
        { weekStart: '2026-10-05', firstOrderAt: at('2026-10-06T18:00:00Z') },
      ],
      '2026-10-19',
      [2],
    );
    expect(streak).toMatchObject({ current: 0, longest: 3, activeThisWeek: false });
    expect(streak.crossings.get(2)).toEqual(at('2026-09-15T18:00:00Z'));
  });

  it('cruza el cambio de año', () => {
    const streak = computeWeeklyStreak(
      [
        { weekStart: '2026-12-21', firstOrderAt: at('2026-12-22T18:00:00Z') },
        { weekStart: '2026-12-28', firstOrderAt: at('2026-12-29T18:00:00Z') },
        { weekStart: '2027-01-04', firstOrderAt: at('2027-01-05T18:00:00Z') },
      ],
      '2027-01-04',
      [2],
    );
    expect(streak.current).toBe(3);
  });

  it('sin pedidos no hay racha', () => {
    expect(computeWeeklyStreak([], '2026-10-19', [2])).toMatchObject({
      current: 0,
      longest: 0,
      activeThisWeek: false,
    });
  });
});
