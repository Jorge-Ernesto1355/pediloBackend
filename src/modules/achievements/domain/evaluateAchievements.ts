import {
  ACHIEVEMENTS,
  ACHIEVEMENT_TRACKS,
  type AchievementDefinition,
  type AchievementMetric,
  type AchievementTrackKey,
  type AchievementUnit,
} from './achievementCatalog.js';

/** Avance real de una métrica: valor actual y cuándo cruzó cada meta (si ya la cruzó). */
export interface MetricProgress {
  current: number;
  crossings: ReadonlyMap<number, Date>;
}

export type ProgressSnapshot = Record<AchievementMetric, MetricProgress>;

export interface UnlockedAchievement {
  key: string;
  unlockedAt: Date;
  /** Valor de la métrica al desbloquearlo (la meta, salvo que no se conozca la fecha exacta). */
  value: number;
  /** Se ganó antes de que el negocio pudiera verlo (p. ej. al lanzar logros con historial). */
  retroactive: boolean;
  seenAt: Date | null;
}

/** Un logro que se detecta mucho después de cruzar la meta no se celebra uno por uno. */
export const RETROACTIVE_AFTER_MS = 72 * 60 * 60 * 1000;

/** Logros cuya meta ya se cruzó y todavía no estaban guardados. Un logro ganado no se pierde. */
export function findNewUnlocks(
  snapshot: ProgressSnapshot,
  stored: readonly Pick<UnlockedAchievement, 'key'>[],
  now: Date,
): UnlockedAchievement[] {
  const storedKeys = new Set(stored.map((achievement) => achievement.key));
  const unlocks: UnlockedAchievement[] = [];
  for (const achievement of ACHIEVEMENTS) {
    if (storedKeys.has(achievement.key)) continue;
    const progress = snapshot[achievement.metric];
    const crossedAt = progress.crossings.get(achievement.threshold);
    if (!crossedAt && progress.current < achievement.threshold) continue;
    const unlockedAt = crossedAt && crossedAt.getTime() <= now.getTime() ? crossedAt : now;
    unlocks.push({
      key: achievement.key,
      unlockedAt,
      value: achievement.threshold,
      retroactive: now.getTime() - unlockedAt.getTime() > RETROACTIVE_AFTER_MS,
      seenAt: null,
    });
  }
  return unlocks;
}

export interface AchievementView {
  key: string;
  title: string;
  description: string;
  threshold: number;
  unlockedAt: string | null;
  seen: boolean;
  retroactive: boolean;
  /** Avance hacia la meta (solo en logros pendientes). */
  progress: { current: number; target: number } | null;
}

export interface AchievementTrackView {
  key: AchievementTrackKey;
  title: string;
  description: string;
  unit: AchievementUnit | null;
  current: number | null;
  achievements: AchievementView[];
}

export interface NextAchievementView extends AchievementView {
  track: AchievementTrackKey;
  unit: AchievementUnit | null;
  progress: { current: number; target: number };
}

export function buildTracks(
  snapshot: ProgressSnapshot,
  unlocked: readonly UnlockedAchievement[],
): AchievementTrackView[] {
  const unlockedByKey = new Map(unlocked.map((achievement) => [achievement.key, achievement]));
  return ACHIEVEMENT_TRACKS.map((track) => {
    const definitions = ACHIEVEMENTS.filter((achievement) => achievement.track === track.key);
    const firstMetric = definitions[0]?.metric;
    return {
      key: track.key,
      title: track.title,
      description: track.description,
      unit: track.unit,
      current: track.unit && firstMetric ? snapshot[firstMetric].current : null,
      achievements: definitions.map((definition) =>
        toView(definition, snapshot, unlockedByKey.get(definition.key)),
      ),
    };
  });
}

function toView(
  definition: AchievementDefinition,
  snapshot: ProgressSnapshot,
  unlocked: UnlockedAchievement | undefined,
): AchievementView {
  return {
    key: definition.key,
    title: definition.title,
    description: definition.description,
    threshold: definition.threshold,
    unlockedAt: unlocked ? unlocked.unlockedAt.toISOString() : null,
    seen: unlocked ? unlocked.seenAt !== null : false,
    retroactive: unlocked?.retroactive ?? false,
    progress: unlocked
      ? null
      : {
          current: Math.min(snapshot[definition.metric].current, definition.threshold),
          target: definition.threshold,
        },
  };
}

/**
 * Siguientes metas, las más cercanas primero. Solo la primera pendiente de cada escalera
 * (los "momentos" dependen de usar una función, no de avanzar, y no entran aquí).
 */
export function pickNextAchievements(
  tracks: readonly AchievementTrackView[],
  limit = 3,
): NextAchievementView[] {
  const candidates: NextAchievementView[] = [];
  for (const track of tracks) {
    if (track.key === 'moments') continue;
    const next = track.achievements.find((achievement) => achievement.unlockedAt === null);
    if (!next?.progress) continue;
    candidates.push({ ...next, track: track.key, unit: track.unit, progress: next.progress });
  }
  return candidates
    .sort((a, b) => ratio(b) - ratio(a) || a.progress.target - b.progress.target)
    .slice(0, limit);
}

function ratio(achievement: NextAchievementView): number {
  return achievement.progress.current / achievement.progress.target;
}
