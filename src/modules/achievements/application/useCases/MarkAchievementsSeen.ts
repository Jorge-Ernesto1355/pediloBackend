import { findAchievement } from '../../domain/achievementCatalog.js';
import type { AchievementsRepository } from '../ports/AchievementsRepository.js';

export class MarkAchievementsSeen {
  constructor(private readonly repository: AchievementsRepository) {}

  async execute(ownerUserId: string, keys: readonly string[], now = new Date()): Promise<void> {
    const known = [...new Set(keys)].filter((key) => findAchievement(key));
    if (!known.length) return;
    const business = await this.repository.findBusiness(ownerUserId);
    await this.repository.markSeen(business.businessId, known, now);
  }
}
