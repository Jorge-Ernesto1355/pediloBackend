import { PrismaClient } from '@prisma/client';
import { PasswordResetRepository } from '../../application/ports/PasswordResetRepository.js';
import {
  authUserCache,
  type AuthUserCacheInvalidator,
} from '@/modules/auth/infrastructure/cache/AuthUserCache.js';

export class PrismaPasswordResetRepository implements PasswordResetRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userCache: AuthUserCacheInvalidator = authUserCache,
  ) {}

  async cleanup(): Promise<void> {
    await this.prisma.passwordResetToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date() } }, { usedAt: { not: null } }] },
    });
  }

  async hasCredential(userId: string): Promise<boolean> {
    const account = await this.prisma.account.findFirst({
      where: { userId, password: { not: null } },
      select: { id: true },
    });
    return account !== null;
  }

  async create(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void> {
    await this.prisma.passwordResetToken.deleteMany({
      where: { userId: input.userId, usedAt: null },
    });
    await this.prisma.passwordResetToken.create({ data: input });
  }

  async resetPassword(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean> {
    // These sessions are deleted with Prisma, outside better-auth's hooks: revoke their cached
    // copies once the transaction has committed.
    let revokedTokens: string[] = [];
    const reset = await this.prisma.$transaction(async (transaction) => {
      const resetToken = await transaction.passwordResetToken.findUnique({
        where: { tokenHash: input.tokenHash },
        select: { id: true, userId: true, expiresAt: true, usedAt: true },
      });

      if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= input.now) return false;

      const consumed = await transaction.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });
      if (consumed.count !== 1) return false;

      const account = await transaction.account.findFirst({
        where: { userId: resetToken.userId, password: { not: null } },
        select: { id: true },
      });
      if (!account) return false;

      await transaction.account.update({
        where: { id: account.id },
        data: { password: input.passwordHash },
      });
      const sessions = await transaction.session.findMany({
        where: { userId: resetToken.userId },
        select: { token: true },
      });
      await transaction.session.deleteMany({ where: { userId: resetToken.userId } });
      revokedTokens = sessions.map((session) => session.token);
      await transaction.passwordResetToken.updateMany({
        where: { userId: resetToken.userId, usedAt: null },
        data: { usedAt: input.now },
      });
      return true;
    });
    if (reset) await this.userCache.revokeSessions(revokedTokens);
    return reset;
  }
}
