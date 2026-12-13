import {
  computeBusinessSetup,
  type BusinessSetup,
  type OptionalSetupStepId,
} from '../../domain/businessSetup.js';
import { BusinessNotFoundError } from '../../domain/errors/BusinessErrors.js';
import type { BusinessSetupRepository } from '../ports/BusinessSetupRepository.js';

export class GetBusinessSetup {
  constructor(private readonly repository: BusinessSetupRepository) {}

  async execute(userId: string): Promise<BusinessSetup> {
    const found = await this.repository.findByUserId(userId);
    if (!found) throw new BusinessNotFoundError();
    return computeBusinessSetup(found.facts);
  }
}

/** Marca un paso opcional como hecho u omitido. Los esenciales salen de los datos: no se marcan. */
export class UpdateBusinessSetupStep {
  constructor(private readonly repository: BusinessSetupRepository) {}

  async execute(
    userId: string,
    step: OptionalSetupStepId,
    status: 'done' | 'skipped',
  ): Promise<BusinessSetup> {
    const found = await this.repository.findByUserId(userId);
    if (!found) throw new BusinessNotFoundError();
    // "Hecho" no se rebaja a "omitido" (p. ej. si vuelve a la guía y omite algo que ya hizo).
    if (found.facts.progress[step] === 'done' && status === 'skipped')
      return computeBusinessSetup(found.facts);
    const progress = { ...found.facts.progress, [step]: status };
    await this.repository.saveProgress(found.businessId, progress);
    return computeBusinessSetup({ ...found.facts, progress });
  }
}
