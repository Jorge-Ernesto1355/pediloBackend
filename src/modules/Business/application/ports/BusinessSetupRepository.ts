import type { BusinessSetupFacts, SetupProgress } from '../../domain/businessSetup.js';

export interface BusinessSetupRepository {
  /** Datos del negocio del usuario para su configuración inicial; `null` si aún no tiene negocio. */
  findByUserId(userId: string): Promise<{ businessId: string; facts: BusinessSetupFacts } | null>;
  saveProgress(businessId: string, progress: SetupProgress): Promise<void>;
}
