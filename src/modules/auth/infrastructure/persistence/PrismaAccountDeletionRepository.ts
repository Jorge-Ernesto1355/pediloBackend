import { PrismaClient } from '@prisma/client';
import {
  AccountDeletionAssets,
  AccountDeletionRepository,
} from '../../application/ports/AccountDeletionRepository.js';
import {
  authUserCache,
  type AuthUserCacheInvalidator,
} from '@/modules/auth/infrastructure/cache/AuthUserCache.js';

export class PrismaAccountDeletionRepository implements AccountDeletionRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userCache: AuthUserCacheInvalidator = authUserCache,
  ) {}

  async deleteByUserId(userId: string): Promise<AccountDeletionAssets> {
    let revokedTokens: string[] = [];
    const assets = await this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.findUnique({
        where: { id: userId },
        select: { businessId: true, email: true },
      });

      if (!user) {
        return { businessImagePublicIds: [], productImagePublicIds: [] };
      }

      const assets: AccountDeletionAssets = {
        businessImagePublicIds: [],
        productImagePublicIds: [],
      };

      if (user.businessId) {
        const [businessImages, productImages] = await Promise.all([
          transaction.businessImage.findMany({
            where: { businessId: user.businessId },
            select: { publicId: true },
          }),
          transaction.product.findMany({
            where: { businessId: user.businessId },
            select: { imagePublicId: true },
          }),
        ]);

        assets.businessImagePublicIds = businessImages.map((image) => image.publicId);
        assets.productImagePublicIds = productImages.flatMap((product) =>
          product.imagePublicId ? [product.imagePublicId] : [],
        );
      }

      // Remove Better Auth and application-owned records explicitly before the
      // business. This keeps the deletion independent of database cascade order.
      const sessions = await transaction.session.findMany({
        where: { userId },
        select: { token: true },
      });
      revokedTokens = sessions.map((session) => session.token);
      await transaction.session.deleteMany({ where: { userId } });
      await transaction.account.deleteMany({ where: { userId } });
      await transaction.passwordResetToken.deleteMany({ where: { userId } });
      await transaction.emailVerificationToken.deleteMany({ where: { userId } });
      await transaction.verification.deleteMany({ where: { identifier: user.email } });

      if (user.businessId) {
        // OrderItem.productId is intentionally RESTRICT, so remove the item
        // references before cascading the business and its products.
        await transaction.orderItem.deleteMany({
          where: { order: { businessId: user.businessId } },
        });
        await transaction.business.delete({ where: { id: user.businessId } });
      }

      await transaction.user.deleteMany({ where: { id: userId } });
      return assets;
    });
    await Promise.all([
      this.userCache.revokeSessions(revokedTokens),
      this.userCache.invalidateUser(userId),
    ]);
    return assets;
  }
}
