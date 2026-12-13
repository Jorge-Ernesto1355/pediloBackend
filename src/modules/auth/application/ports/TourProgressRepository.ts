/** Recorridos guiados del panel cuyo avance se guarda por usuario. */
export const TOUR_IDS = ['comanda'] as const;
export type TourId = (typeof TOUR_IDS)[number];

/** Última versión de cada recorrido que el usuario terminó o saltó (null: nunca). */
export type TourProgress = Record<TourId, number | null>;

export interface TourProgressRepository {
  get(userId: string): Promise<TourProgress | null>;
  /** Guarda `version` solo si es mayor que la guardada; devuelve la versión resultante. */
  raise(userId: string, tour: TourId, version: number): Promise<number | null>;
}
