import type { WeeklyShifts } from '../../domain/openingHours.js';

export type StoredSchedule = {
  days: unknown;
  openTime: string;
  closeTime: string;
  shifts: unknown;
  isClosed: boolean;
  closedUntil: Date | null;
  lastOrderMinutes: number;
};

export type StoredHours = {
  businessId: string;
  /** Switch del menú público (Business.publicMenuEnabled). No afecta los pedidos en mesa. */
  publicMenuEnabled: boolean;
  /** Zona horaria del restaurante (BusinessSettings.timezone). */
  timezone: string;
  /** null = el negocio no tiene horario guardado. */
  schedule: StoredSchedule | null;
};

export interface HoursRepository {
  /** Horario del negocio del usuario autenticado; null si no tiene negocio. */
  findForOwner(ownerUserId: string): Promise<StoredHours | null>;
  findForBusiness(businessId: string): Promise<StoredHours | null>;
  /**
   * Guarda los turnos por día y mantiene al día el horario simple (días activos y la primera
   * franja), que es lo que muestra el encabezado del menú público.
   */
  saveWeek(
    businessId: string,
    input: {
      week: WeeklyShifts;
      lastOrderMinutes: number;
      legacy: { days: unknown; openTime: string; closeTime: string };
    },
  ): Promise<void>;
  setManualClosed(
    businessId: string,
    input: { isClosed: boolean; closedUntil: Date | null },
  ): Promise<void>;
  setPublicMenuEnabled(businessId: string, enabled: boolean): Promise<void>;
}
