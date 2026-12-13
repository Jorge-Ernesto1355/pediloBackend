import { Prisma, type PrismaClient } from '@prisma/client';
import type { BusinessSetupRepository } from '../../application/ports/BusinessSetupRepository.js';
import { parseSetupProgress, type SetupProgress } from '../../domain/businessSetup.js';

export class PrismaBusinessSetupRepository implements BusinessSetupRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByUserId(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        business: {
          select: { id: true, setupProgress: true, settings: { select: { whatsapp: true } } },
        },
      },
    });
    const business = user?.business;
    if (!business) return null;
    const productCount = await this.prisma.product.count({ where: { businessId: business.id } });
    return {
      businessId: business.id,
      facts: {
        hasWhatsapp: Boolean(business.settings?.whatsapp?.trim()),
        productCount,
        progress: parseSetupProgress(business.setupProgress),
      },
    };
  }

  async saveProgress(businessId: string, progress: SetupProgress): Promise<void> {
    await this.prisma.business.update({
      where: { id: businessId },
      data: { setupProgress: progress as Prisma.InputJsonObject },
    });
  }
}
