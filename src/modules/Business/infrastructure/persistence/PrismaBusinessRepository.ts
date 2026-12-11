import { Prisma, PrismaClient } from '@prisma/client';
import { Business, BusinessProps, BusinessScheduleDay } from '../../domain/Entities/Business.js';
import {
  BusinessAlreadyExistsError,
  SlugChangeLimitReachedError,
  UserAlreadyHasBusinessError,
} from '../../domain/errors/BusinessErrors.js';
import { MAX_SLUG_CHANGES, slugReleaseCutoff } from '../../domain/businessSlug.js';
import {
  BusinessRepository,
  BusinessImageAsset,
  BusinessImageType,
  CreateBusinessRepositoryInput,
  UpdateBusinessRepositoryInput,
} from '../../domain/ports/BusinessRepository.js';
import {
  authUserCache,
  type AuthUserCacheInvalidator,
} from '@/modules/auth/infrastructure/cache/AuthUserCache.js';

export class PrismaBusinessRepository implements BusinessRepository {
  constructor(
    private readonly prisma: PrismaClient,
    // /me returns user.businessId, so creating or deleting a business refreshes cached users.
    private readonly userCache: AuthUserCacheInvalidator = authUserCache,
  ) {}

  async create(input: CreateBusinessRepositoryInput): Promise<Business> {
    try {
      const row = await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({ where: { id: input.ownerUserId } });
        if (!user || user.businessId) throw new UserAlreadyHasBusinessError();

        // Si era la URL anterior (ya liberada) de otro negocio, deja de abrir aquel menú.
        await transaction.businessSlugHistory.deleteMany({ where: { slug: input.slug } });
        const business = await transaction.business.create({
          data: {
            name: input.name,
            slug: input.slug,
            description: input.description,
            logoUrl: input.logoUrl,
            coverUrl: input.coverUrl,
            ubication: input.ubication,
          },
        });

        if (input.ubicationMaps) {
          const ubicationMapsModel = await transaction.ubicationMaps.create({
            data: {
              businessId: business.id,
              latitude: input.ubicationMaps.latitude,
              longitude: input.ubicationMaps.longitude,
            },
          });

          await transaction.business.update({
            where: { id: business.id },
            data: { ubicationMapsId: ubicationMapsModel.id },
          });
        }

        if (input.businessSchedule) {
          const schedule = await transaction.businessSchedule.create({
            data: {
              businessId: business.id,
              days: toJsonDays(input.businessSchedule.days),
              openTime: input.businessSchedule.openTime,
              closeTime: input.businessSchedule.closeTime,
            },
          });
          await transaction.business.update({
            where: { id: business.id },
            data: { scheduleId: schedule.id },
          });
        }
        await transaction.user.update({
          where: { id: input.ownerUserId },
          data: { businessId: business.id },
        });
        await transaction.businessMember.create({
          data: { businessId: business.id, userId: input.ownerUserId, role: 'OWNER' },
        });
        return transaction.business.findUniqueOrThrow({
          where: { id: business.id },
          include: { businessSchedule: true, ubicationMaps: true },
        });
      });
      await this.userCache.invalidateUser(input.ownerUserId);
      return this.toDomain(row);
    } catch (error) {
      if (isUniqueError(error)) throw new BusinessAlreadyExistsError();
      throw error;
    }
  }

  async getById(id: string): Promise<Business | null> {
    const row = await this.prisma.business.findUnique({
      where: { id },
      include: { businessSchedule: true, ubicationMaps: true },
    });
    return row ? this.toDomain(row) : null;
  }

  async getBySlug(slug: string): Promise<Business | null> {
    const row = await this.prisma.business.findUnique({
      where: { slug },
      include: { businessSchedule: true, ubicationMaps: true },
    });
    return row ? this.toDomain(row) : null;
  }

  async isSlugTaken(slug: string, exceptBusinessId?: string): Promise<boolean> {
    const [current, previous] = await Promise.all([
      this.prisma.business.findUnique({ where: { slug }, select: { id: true } }),
      this.prisma.businessSlugHistory.findUnique({
        where: { slug },
        select: { businessId: true, lastVisitedAt: true },
      }),
    ]);
    if (current && current.id !== exceptBusinessId) return true;
    if (!previous || previous.businessId === exceptBusinessId) return false;
    // Anterior de otro negocio: apartada solo mientras la sigan visitando.
    return previous.lastVisitedAt >= slugReleaseCutoff();
  }

  async getByUserId(userId: string): Promise<Business | null> {
    const row = await this.prisma.business.findFirst({
      where: { users: { some: { id: userId } } },
      include: { businessSchedule: true, ubicationMaps: true },
    });
    return row ? this.toDomain(row) : null;
  }

  async list(skip: number, take: number): Promise<Business[]> {
    const rows = await this.prisma.business.findMany({
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: { businessSchedule: true, ubicationMaps: true },
    });
    return rows.map((row) => this.toDomain(row));
  }

  async update(id: string, input: UpdateBusinessRepositoryInput): Promise<Business | null> {
    try {
      const row = await this.prisma.$transaction(async (transaction) => {
        const data: Prisma.BusinessUpdateInput = {};
        if (input.name !== undefined && input.name !== null) data.name = input.name;
        if (input.slug !== undefined && input.slug !== null) data.slug = input.slug;
        if (input.description !== undefined) data.description = input.description;
        if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl;
        if (input.coverUrl !== undefined) data.coverUrl = input.coverUrl;
        if (input.ubication !== undefined) data.ubication = input.ubication;
        if (input.ubicationMaps === null) {
          data.ubicationMapsId = null;
        } else if (input.ubicationMaps !== undefined) {
          data.ubicationMaps = {
            upsert: {
              create: {
                latitude: input.ubicationMaps.latitude,
                longitude: input.ubicationMaps.longitude,
              },
              update: {
                latitude: input.ubicationMaps.latitude,
                longitude: input.ubicationMaps.longitude,
              },
            },
          };
        }
        if (input.slug !== undefined && input.slug !== null) {
          const current = await transaction.business.findUnique({
            where: { id },
            select: { slug: true },
          });
          if (current && current.slug !== input.slug) {
            // Cuenta el cambio solo si le quedan: condicionado en la misma escritura para que
            // dos guardados simultáneos no pasen ambos el límite.
            const counted = await transaction.business.updateMany({
              where: { id, slugChangeCount: { lt: MAX_SLUG_CHANGES } },
              data: { slugChangeCount: { increment: 1 } },
            });
            if (counted.count === 0) throw new SlugChangeLimitReachedError();
            // La nueva deja de ser "anterior": es suya de antes o una ya liberada de otro negocio
            // (el caso de uso ya comprobó que no está ocupada).
            await transaction.businessSlugHistory.deleteMany({ where: { slug: input.slug } });
            // La actual pasa al historial para que sus enlaces sigan funcionando, con el mes sin
            // visitas contando desde hoy. Si ya estaba (la usó antes), se renueva en vez de
            // duplicarse (duplicarla rompía el cambio con un 409).
            await transaction.businessSlugHistory.upsert({
              where: { slug: current.slug },
              create: { slug: current.slug, businessId: id },
              update: { businessId: id, lastVisitedAt: new Date() },
            });
          }
        }
        await transaction.business.update({ where: { id }, data });

        if (input.ubicationMaps === null) {
          await transaction.ubicationMaps.deleteMany({ where: { businessId: id } });
        }

        if (input.businessSchedule) {
          const scheduleData = {
            days: toJsonDays(input.businessSchedule.days),
            openTime: input.businessSchedule.openTime,
            closeTime: input.businessSchedule.closeTime,
          };
          const existingSchedule = await transaction.businessSchedule.findUnique({
            where: { businessId: id },
          });
          if (existingSchedule) {
            // Si el horario simple cambió de verdad, manda él: se descartan los turnos por
            // día de Ajustes → Horario y pedidos. Guardar el perfil sin tocar horas no los borra.
            const simpleChanged =
              JSON.stringify(existingSchedule.days) !== JSON.stringify(scheduleData.days) ||
              existingSchedule.openTime !== scheduleData.openTime ||
              existingSchedule.closeTime !== scheduleData.closeTime;
            await transaction.businessSchedule.update({
              where: { id: existingSchedule.id },
              data: simpleChanged ? { ...scheduleData, shifts: Prisma.DbNull } : scheduleData,
            });
          } else {
            const schedule = await transaction.businessSchedule.create({
              data: { businessId: id, ...scheduleData },
            });
            await transaction.business.update({
              where: { id },
              data: { scheduleId: schedule.id },
            });
          }
        }

        return transaction.business.findUniqueOrThrow({
          where: { id },
          include: { businessSchedule: true, ubicationMaps: true },
        });
      });
      return this.toDomain(row);
    } catch (error) {
      if (isNotFoundError(error)) return null;
      if (isUniqueError(error)) throw new BusinessAlreadyExistsError();
      throw error;
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const affectedUserIds = await this.prisma.$transaction(async (transaction) => {
        const users = await transaction.user.findMany({
          where: { businessId: id },
          select: { id: true },
        });
        await transaction.user.updateMany({
          where: { businessId: id },
          data: { businessId: null },
        });
        await transaction.business.delete({ where: { id } });
        return users.map((user) => user.id);
      });
      await Promise.all(affectedUserIds.map((userId) => this.userCache.invalidateUser(userId)));
      return true;
    } catch (error) {
      if (isNotFoundError(error)) return false;
      throw error;
    }
  }

  async getImages(id: string): Promise<BusinessImageAsset[]> {
    const images = await this.prisma.businessImage.findMany({
      where: { businessId: id },
    });
    return images.map((image) => ({
      url: image.url,
      publicId: image.publicId,
      blurUrl: image.blurUrl,
      type: image.type as BusinessImageType,
    }));
  }

  async saveImage(id: string, image: BusinessImageAsset): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const businessData =
        image.type === 'LOGO'
          ? { logoUrl: image.url, logoBlurUrl: image.blurUrl }
          : { coverUrl: image.url, coverBlurUrl: image.blurUrl };

      await transaction.business.update({ where: { id }, data: businessData });
      await transaction.businessImage.upsert({
        where: { businessId_type: { businessId: id, type: image.type } },
        create: {
          businessId: id,
          type: image.type,
          url: image.url,
          publicId: image.publicId,
          blurUrl: image.blurUrl,
        },
        update: {
          url: image.url,
          publicId: image.publicId,
          blurUrl: image.blurUrl,
        },
      });
    });
  }

  async deleteImage(id: string, type: BusinessImageType): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const businessData =
        type === 'LOGO'
          ? { logoUrl: null, logoBlurUrl: null }
          : { coverUrl: null, coverBlurUrl: null };
      await transaction.business.update({ where: { id }, data: businessData });
      await transaction.businessImage.deleteMany({ where: { businessId: id, type } });
    });
  }

  private toDomain(
    row: Prisma.BusinessGetPayload<{ include: { businessSchedule: true; ubicationMaps: true } }>,
  ): Business {
    const props: BusinessProps = {
      id: row.id,
      name: row.name,
      slug: row.slug,
      slugChangeCount: row.slugChangeCount,
      qrCodeToken: row.qrCodeToken,
      description: row.description,
      logoUrl: row.logoUrl ?? undefined,
      logoBlurUrl: row.logoBlurUrl ?? undefined,
      coverUrl: row.coverUrl ?? undefined,
      coverBlurUrl: row.coverBlurUrl ?? undefined,
      ubication: row.ubication,
      ubicationMaps: row.ubicationMaps
        ? {
            latitude: row.ubicationMaps.latitude.toNumber(),
            longitude: row.ubicationMaps.longitude.toNumber(),
          }
        : undefined,
      businessSchedule: row.businessSchedule
        ? {
            days: fromJsonDays(row.businessSchedule.days),
            openTime: row.businessSchedule.openTime,
            closeTime: row.businessSchedule.closeTime,
          }
        : undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    return Business.create(props);
  }
}

function toJsonDays(days: BusinessScheduleDay[]): Prisma.InputJsonValue {
  return days as unknown as Prisma.InputJsonValue;
}

function fromJsonDays(value: Prisma.JsonValue): BusinessScheduleDay[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((day) => {
      if (typeof day !== 'object' || day === null || Array.isArray(day)) return false;
      const candidate = day as Record<string, Prisma.JsonValue>;
      return (
        typeof candidate.key === 'string' &&
        typeof candidate.label === 'string' &&
        typeof candidate.enabled === 'boolean'
      );
    })
    .map((day) => {
      const candidate = day as Record<string, Prisma.JsonValue>;
      return {
        key: candidate.key as string,
        label: candidate.label as string,
        enabled: candidate.enabled as boolean,
      };
    });
}

function isUniqueError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function isNotFoundError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}
