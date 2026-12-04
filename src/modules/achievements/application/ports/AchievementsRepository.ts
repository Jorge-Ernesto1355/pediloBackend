import type { AchievementMetric } from '../../domain/achievementCatalog.js';
import type { MetricProgress, UnlockedAchievement } from '../../domain/evaluateAchievements.js';
import type { ActiveWeek } from '../../domain/weeklyStreak.js';

export interface AchievementsBusiness {
  businessId: string;
  businessName: string;
  timezone: string;
  createdAt: Date;
}

/** Un periodo (día o semana, en la zona del negocio) con sus ventas y pedidos. */
export interface PeriodTotal {
  /** YYYY-MM-DD: el día, o el lunes de la semana. */
  period: string;
  sales: number;
  orders: number;
}

export interface BusinessRecordsData {
  /** Los dos mejores días por ventas, el mejor primero. */
  topDaysBySales: PeriodTotal[];
  /** Los dos días con más pedidos, el mejor primero. */
  topDaysByOrders: PeriodTotal[];
  /** Las dos mejores semanas por ventas, la mejor primero. */
  topWeeksBySales: PeriodTotal[];
}

/** Métricas que se fechan con consultas; la racha y el aniversario se calculan en el dominio. */
export type QueriedMetric = Exclude<AchievementMetric, 'weeklyStreak' | 'yearsOnPedilo'>;

export interface AchievementsRepository {
  findBusiness(ownerUserId: string): Promise<AchievementsBusiness>;
  loadMetricProgress(
    businessId: string,
    thresholds: Record<QueriedMetric, number[]>,
  ): Promise<Record<QueriedMetric, MetricProgress>>;
  loadActiveWeeks(businessId: string, timezone: string): Promise<ActiveWeek[]>;
  loadRecords(businessId: string, timezone: string): Promise<BusinessRecordsData>;
  listUnlocked(businessId: string): Promise<UnlockedAchievement[]>;
  /** Guarda logros nuevos; los que ya existan se dejan como estaban. */
  saveUnlocked(businessId: string, achievements: readonly UnlockedAchievement[]): Promise<void>;
  markSeen(businessId: string, keys: readonly string[], seenAt: Date): Promise<void>;
}
