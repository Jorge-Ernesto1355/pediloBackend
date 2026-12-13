import type { PrismaClient } from '@prisma/client';
import {
  TourId,
  TourProgress,
  TourProgressRepository,
} from '../../application/ports/TourProgressRepository.js';

export class PrismaTourProgressRepository implements TourProgressRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(userId: string): Promise<TourProgress | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { comandaTourVersion: true },
    });
    return user ? { comanda: user.comandaTourVersion } : null;
  }

  async raise(userId: string, tour: TourId, version: number): Promise<number | null> {
    // Un solo UPDATE condicional: dos pestañas que terminan a la vez no bajan la versión.
    if (tour === 'comanda') {
      await this.prisma.user.updateMany({
        where: {
          id: userId,
          OR: [{ comandaTourVersion: null }, { comandaTourVersion: { lt: version } }],
        },
        data: { comandaTourVersion: version },
      });
    }
    const progress = await this.get(userId);
    return progress ? progress[tour] : null;
  }
}
