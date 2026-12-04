import { addDays, localDate, type DateParts } from '@/shared/time/business-period.js';
import { ACHIEVEMENTS, thresholdsByMetric } from '../../domain/achievementCatalog.js';
import {
  buildTracks,
  findNewUnlocks,
  pickNextAchievements,
  type AchievementTrackView,
  type MetricProgress,
  type NextAchievementView,
  type ProgressSnapshot,
} from '../../domain/evaluateAchievements.js';
import { computeWeeklyStreak } from '../../domain/weeklyStreak.js';
import type {
  AchievementsRepository,
  PeriodTotal,
  QueriedMetric,
} from '../ports/AchievementsRepository.js';

export type BusinessRecordKey = 'bestDaySales' | 'bestDayOrders' | 'bestWeekSales';

export interface BusinessRecordView {
  key: BusinessRecordKey;
  /** Ventas en pesos o número de pedidos, según el récord. */
  value: number;
  /** YYYY-MM-DD: el día, o el lunes de la semana. */
  period: string;
  previous: { value: number; period: string } | null;
  /** El récord es de hoy (o de esta semana): se acaba de romper. */
  isCurrent: boolean;
}

export interface AchievementsResponse {
  businessName: string;
  timezone: string;
  generatedAt: string;
  summary: { unlocked: number; total: number };
  streak: { current: number; longest: number; activeThisWeek: boolean };
  next: NextAchievementView[];
  records: BusinessRecordView[];
  tracks: AchievementTrackView[];
}

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export class GetAchievements {
  constructor(private readonly repository: AchievementsRepository) {}

  async execute(ownerUserId: string, now = new Date()): Promise<AchievementsResponse> {
    const business = await this.repository.findBusiness(ownerUserId);
    const thresholds = thresholdsByMetric();
    const { weeklyStreak, yearsOnPedilo, ...queried } = thresholds;

    const [metrics, weeks, records, stored] = await Promise.all([
      this.repository.loadMetricProgress(
        business.businessId,
        queried as Record<QueriedMetric, number[]>,
      ),
      this.repository.loadActiveWeeks(business.businessId, business.timezone),
      this.repository.loadRecords(business.businessId, business.timezone),
      this.repository.listUnlocked(business.businessId),
    ]);

    const today = localDate(now, business.timezone);
    const currentWeekStart = toIsoDate(mondayOf(today));
    const streak = computeWeeklyStreak(weeks, currentWeekStart, weeklyStreak);
    const snapshot: ProgressSnapshot = {
      ...metrics,
      weeklyStreak: { current: streak.current, crossings: streak.crossings },
      yearsOnPedilo: anniversaryProgress(business.createdAt, now, yearsOnPedilo),
    };

    const newUnlocks = findNewUnlocks(snapshot, stored, now);
    if (newUnlocks.length) await this.repository.saveUnlocked(business.businessId, newUnlocks);
    const unlocked = [...stored, ...newUnlocks];
    const tracks = buildTracks(snapshot, unlocked);
    const knownKeys = new Set(ACHIEVEMENTS.map((achievement) => achievement.key));

    return {
      businessName: business.businessName,
      timezone: business.timezone,
      generatedAt: now.toISOString(),
      summary: {
        unlocked: unlocked.filter((achievement) => knownKeys.has(achievement.key)).length,
        total: ACHIEVEMENTS.length,
      },
      streak: {
        current: streak.current,
        longest: streak.longest,
        activeThisWeek: streak.activeThisWeek,
      },
      next: pickNextAchievements(tracks),
      records: [
        toRecord('bestDaySales', records.topDaysBySales, 'sales', toIsoDate(today)),
        toRecord('bestDayOrders', records.topDaysByOrders, 'orders', toIsoDate(today), 2),
        toRecord('bestWeekSales', records.topWeeksBySales, 'sales', currentWeekStart),
      ].filter((record): record is BusinessRecordView => record !== null),
      tracks,
    };
  }
}

function anniversaryProgress(
  createdAt: Date,
  now: Date,
  thresholds: readonly number[],
): MetricProgress {
  const years = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / YEAR_MS));
  const crossings = new Map<number, Date>();
  for (const threshold of thresholds) {
    if (years < threshold) continue;
    const anniversary = new Date(createdAt);
    anniversary.setUTCFullYear(anniversary.getUTCFullYear() + threshold);
    crossings.set(threshold, anniversary);
  }
  return { current: years, crossings };
}

function toRecord(
  key: BusinessRecordKey,
  top: readonly PeriodTotal[],
  field: 'sales' | 'orders',
  currentPeriod: string,
  /** Por debajo de esto no es un récord que valga la pena mostrar (p. ej. "1 pedido"). */
  minimum = Number.MIN_VALUE,
): BusinessRecordView | null {
  const best = top[0];
  if (!best || best[field] < minimum) return null;
  const previous = top[1];
  return {
    key,
    value: best[field],
    period: best.period,
    previous:
      previous && previous[field] > 0 ? { value: previous[field], period: previous.period } : null,
    isCurrent: best.period === currentPeriod,
  };
}

function mondayOf(day: DateParts): DateParts {
  const weekday = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

function toIsoDate(day: DateParts): string {
  return `${day.year}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}
