// Racha de semanas seguidas con al menos un pedido. Se mide por semana (lunes a domingo, en la
// zona horaria del negocio) y no por día: un negocio que cierra los domingos no pierde la racha.

export interface ActiveWeek {
  /** Lunes de la semana en la zona del negocio, YYYY-MM-DD. */
  weekStart: string;
  /** Primer pedido de esa semana: es el momento en que esa semana "contó". */
  firstOrderAt: Date;
}

export interface WeeklyStreak {
  /** Semanas seguidas hasta hoy. La semana en curso sin pedidos todavía no rompe la racha. */
  current: number;
  longest: number;
  activeThisWeek: boolean;
  /** Fecha en que la racha llegó por primera vez a cada meta. */
  crossings: Map<number, Date>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function weekIndex(weekStart: string): number {
  const [year, month, day] = weekStart.split('-').map(Number);
  return Math.round(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1) / (7 * DAY_MS));
}

export function computeWeeklyStreak(
  weeks: readonly ActiveWeek[],
  currentWeekStart: string,
  thresholds: readonly number[],
): WeeklyStreak {
  const sorted = [...weeks].sort((a, b) => weekIndex(a.weekStart) - weekIndex(b.weekStart));
  const crossings = new Map<number, Date>();
  let longest = 0;
  let run = 0;
  let previousIndex: number | null = null;

  for (const week of sorted) {
    const index = weekIndex(week.weekStart);
    if (index === previousIndex) continue;
    run = previousIndex !== null && index === previousIndex + 1 ? run + 1 : 1;
    previousIndex = index;
    longest = Math.max(longest, run);
    for (const threshold of thresholds) {
      if (run === threshold && !crossings.has(threshold))
        crossings.set(threshold, week.firstOrderAt);
    }
  }

  const currentIndex = weekIndex(currentWeekStart);
  const activeThisWeek = previousIndex === currentIndex;
  const alive = previousIndex !== null && currentIndex - previousIndex <= 1;
  return { current: alive ? run : 0, longest, activeThisWeek, crossings };
}
