import { describe, expect, it, vi } from 'vitest';
import { Business } from '../../domain/Entities/Business.js';
import type { BusinessRepository } from '../../domain/ports/BusinessRepository.js';
import type { ImageStorage } from '../ports/ImageStorage.js';
import { UpdateBusiness } from './UpdateBusiness.js';

const owned = Business.create({
  id: 'biz-1',
  name: 'Tacos Don Pepe',
  slug: 'tacos-don-pepe',
  slugChangeCount: 0,
  qrCodeToken: 'qr',
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('fotos del negocio en su carpeta', () => {
  it('sube el logo a la carpeta del negocio y borra el de la ruta anterior', async () => {
    const repo = {
      getByUserId: vi.fn().mockResolvedValue(owned),
      isSlugTaken: vi.fn().mockResolvedValue(false),
      getImages: vi
        .fn()
        .mockResolvedValue([{ type: 'LOGO', publicId: 'business-logos/biz-1/logo', url: 'u' }]),
      update: vi.fn().mockResolvedValue(owned),
      getById: vi.fn().mockResolvedValue(owned),
      saveImage: vi.fn(),
    } as unknown as BusinessRepository;
    const storage: ImageStorage = {
      upload: vi
        .fn()
        .mockResolvedValue({ url: 'new', publicId: 'businesses/biz-1/logo', blurUrl: 'b' }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const logoFile = { buffer: Buffer.from('png'), mimetype: 'image/png' };

    await new UpdateBusiness(repo, storage).execute('user-1', 'biz-1', { logoFile } as never);

    expect(storage.upload).toHaveBeenCalledWith(logoFile, 'businesses/biz-1/logo', 'LOGO');
    expect(storage.delete).toHaveBeenCalledWith('business-logos/biz-1/logo');
  });
});
