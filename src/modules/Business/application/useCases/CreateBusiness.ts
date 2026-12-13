import { Business } from '../../domain/Entities/Business.js';
import { businessImagePublicId } from '@/shared/images/cloudinary-paths.js';
import {
    BusinessAlreadyExistsError,
    InvalidBusinessSlugError,
    UserAlreadyHasBusinessError,
} from '../../domain/errors/BusinessErrors.js';
import { isValidBusinessSlug, slugifyBusinessName } from '../../domain/businessSlug.js';
import { BusinessRepository } from '../../domain/ports/BusinessRepository.js';
import { isReservedBusinessSlug } from '../../domain/reservedSlugs.js';
import { CreateBusinessDTO } from '../dto/BusinessDTO.js';
import { ImageStorage } from '../ports/ImageStorage.js';

export class CreateBusiness {
    constructor(
        private readonly businessRepository: BusinessRepository,
        private readonly imageStorage: ImageStorage,
    ) { }

    async execute(ownerUserId: string, dto: CreateBusinessDTO): Promise<Business> {
        if (await this.businessRepository.getByUserId(ownerUserId))
            throw new UserAlreadyHasBusinessError();

        const slug = dto.slug ?? slugifyBusinessName(dto.name);
        // Aunque la ruta HTTP ya lo valida, este caso de uso no confía en quien lo llame: un
        // nombre como "!!!!!" daría un slug vacío.
        if (!isValidBusinessSlug(slug)) throw new InvalidBusinessSlugError();
        // Reservado (rutas de Pedilo) u ocupado (actual o anterior de otro negocio).
        if (isReservedBusinessSlug(slug) || (await this.businessRepository.isSlugTaken(slug)))
            throw new BusinessAlreadyExistsError();

        const business = await this.businessRepository.create({
            ...dto,
            logoUrl: undefined,
            coverUrl: undefined,
            slug,
            ownerUserId,
        });

        const uploadedImages: string[] = [];
        try {
            uploadedImages.push(...(await this.saveImageIfProvided(business.id, 'LOGO', dto.logoFile)));
            uploadedImages.push(...(await this.saveImageIfProvided(business.id, 'COVER', dto.coverFile)));
        } catch (error) {
            await Promise.all(
                uploadedImages.map((publicId) => this.imageStorage.delete(publicId).catch(() => undefined)),
            );
            await this.businessRepository.delete(business.id);
            throw error;
        }
        return (await this.businessRepository.getById(business.id))!;
    }

    private async saveImageIfProvided(
        id: string,
        type: 'LOGO' | 'COVER',
        source?: import('../../domain/Entities/BusinessImage.js').BusinessImageFile,
    ): Promise<string[]> {
        if (!source) return [];
        const image = await this.imageStorage.upload(
            source,
            businessImagePublicId(id, type === 'LOGO' ? 'logo' : 'cover'),
            type,
        );
        await this.businessRepository.saveImage(id, { ...image, type });
        return [image.publicId];
    }
}
