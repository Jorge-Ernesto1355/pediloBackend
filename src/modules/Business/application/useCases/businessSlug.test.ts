import { describe, expect, it, vi } from 'vitest';
import {
  BusinessAlreadyExistsError,
  InvalidBusinessSlugError,
} from '../../domain/errors/BusinessErrors.js';
import type { BusinessRepository } from '../../domain/ports/BusinessRepository.js';
import { isValidBusinessSlug, slugifyBusinessName } from '../../domain/businessSlug.js';
import { isReservedBusinessSlug } from '../../domain/reservedSlugs.js';
import {
  businessSlugSchema,
  createBusinessSchema,
  updateBusinessSchema,
} from '../../presentation/http/validators/business.schemas.js';
import type { ImageStorage } from '../ports/ImageStorage.js';
import { CreateBusiness } from './CreateBusiness.js';
import { UpdateBusiness } from './UpdateBusiness.js';

function repository(overrides: Partial<Record<keyof BusinessRepository, unknown>> = {}) {
  return {
    getByUserId: vi.fn().mockResolvedValue(null),
    getBySlug: vi.fn().mockResolvedValue(null),
    isSlugTaken: vi.fn().mockResolvedValue(false),
    create: vi.fn().mockResolvedValue({ id: 'biz-new' }),
    getById: vi.fn().mockResolvedValue({ id: 'biz-new' }),
    update: vi.fn().mockResolvedValue({ id: 'biz-1' }),
    getImages: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as BusinessRepository;
}
const storage = {} as ImageStorage;
const valid = { name: 'Tacos Don Pepe', slug: 'tacos-don-pepe' };

describe('forma del slug', () => {
  it.each([
    ['', 'vacío'],
    ['     ', 'solo espacios'],
    ['tacos_don_pepe', 'guion bajo'],
    ['tacos don pepe', 'espacios'],
    ['Tacos-Don-Pepe', 'mayúsculas'],
    ['taquería-güero', 'acentos'],
    ['tacos--pepe', 'guiones dobles'],
    ['-tacos-pepe', 'guion al inicio'],
    ['tacos-pepe-', 'guion al final'],
    ['tacos.pepe', 'punto'],
    ['tacos/pepe', 'barra'],
    ['tacos%20pepe', 'codificado'],
    ['tаcos-pepe', 'letra cirílica parecida (homógrafo)'],
    ['taco', 'muy corto'],
    ['a'.repeat(41), 'muy largo'],
  ])('rechaza %j (%s)', (slug) => {
    expect(isValidBusinessSlug(slug)).toBe(false);
    expect(createBusinessSchema.safeParse({ ...valid, slug }).success).toBe(false);
    expect(updateBusinessSchema.safeParse({ slug }).success).toBe(false);
  });

  it('acepta minúsculas, números y guiones sueltos', () => {
    for (const slug of ['tacos-don-pepe', 'sushi24', 'la-esquina-2']) {
      expect(isValidBusinessSlug(slug)).toBe(true);
      expect(createBusinessSchema.safeParse({ ...valid, slug }).success).toBe(true);
    }
  });

  it('la búsqueda pública solo acepta algo con forma de slug', () => {
    expect(businessSlugSchema.safeParse({ slug: 'tacos-don-pepe' }).success).toBe(true);
    expect(businessSlugSchema.safeParse({ slug: "x' OR 1=1 --" }).success).toBe(false);
    expect(businessSlugSchema.safeParse({ slug: '../admin' }).success).toBe(false);
  });

  it('convierte un nombre en slug sin acentos y lo recorta a 40', () => {
    expect(slugifyBusinessName('Taquería El Güero!!')).toBe('taqueria-el-guero');
    expect(slugifyBusinessName('!!!!!')).toBe('');
    expect(slugifyBusinessName('a'.repeat(39) + ' bc').length).toBeLessThanOrEqual(40);
  });
});

describe('slugs reservados', () => {
  it('reserva las rutas del frontend y lo que suplanta a Pedilo', () => {
    for (const slug of [
      'dashboard',
      'privacidad',
      'reset-password',
      'verify-email',
      'soporte',
      'admin',
    ])
      expect(isReservedBusinessSlug(slug)).toBe(true);
    expect(isReservedBusinessSlug('pedilo-soporte')).toBe(true);
    expect(isReservedBusinessSlug('pediloapp')).toBe(true);
    expect(isReservedBusinessSlug('tacos-don-pepe')).toBe(false);
    expect(isReservedBusinessSlug('mi-pedido-tacos')).toBe(false);
  });
});

describe('nombre y textos del negocio', () => {
  it.each([
    ['Tacos‮orueg', 'invierte el texto (RLO)'],
    ['Tacos​Don Pepe', 'espacio de ancho cero'],
    ['Tacos\nDon Pepe', 'salto de línea'],
    ['!!!!!', 'sin letras ni números'],
    ['   ab   ', 'muy corto al quitar espacios'],
  ])('rechaza el nombre %j (%s)', (name) => {
    expect(createBusinessSchema.safeParse({ ...valid, name }).success).toBe(false);
  });

  it('acepta nombres normales, con acentos y con emojis compuestos', () => {
    for (const name of ['Taquería El Güero', 'Cocina 👨‍🍳 Ana'])
      expect(createBusinessSchema.safeParse({ ...valid, name }).success).toBe(true);
  });

  it('la descripción puede tener saltos de línea, pero no caracteres ocultos', () => {
    expect(updateBusinessSchema.safeParse({ description: 'Tacos\ny más' }).success).toBe(true);
    expect(updateBusinessSchema.safeParse({ description: 'Tacos‮' }).success).toBe(false);
    expect(updateBusinessSchema.safeParse({ ubication: 'Centro​' }).success).toBe(false);
  });
});

describe('URLs anteriores de otros negocios', () => {
  it('no se puede crear un negocio con la URL anterior de otro (sus QR impresos)', async () => {
    const repo = repository({ isSlugTaken: vi.fn().mockResolvedValue(true) });
    await expect(
      new CreateBusiness(repo, storage).execute('user-2', valid as never),
    ).rejects.toBeInstanceOf(BusinessAlreadyExistsError);
    expect(repo.isSlugTaken).toHaveBeenCalledWith('tacos-don-pepe');
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('tampoco se puede cambiar a la URL anterior de otro negocio', async () => {
    const repo = repository({
      getByUserId: vi.fn().mockResolvedValue({ id: 'biz-2', slug: 'otro-negocio' }),
      isSlugTaken: vi.fn().mockResolvedValue(true),
    });
    await expect(
      new UpdateBusiness(repo, storage).execute('user-2', 'biz-2', {
        slug: 'tacos-don-pepe',
      } as never),
    ).rejects.toBeInstanceOf(BusinessAlreadyExistsError);
    expect(repo.isSlugTaken).toHaveBeenCalledWith('tacos-don-pepe', 'biz-2');
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('un nombre sin letras ni números, sin slug, no crea un negocio con URL vacía', async () => {
    const repo = repository();
    await expect(
      new CreateBusiness(repo, storage).execute('user-1', { name: '!!!!!' } as never),
    ).rejects.toBeInstanceOf(InvalidBusinessSlugError);
    expect(repo.create).not.toHaveBeenCalled();
  });
});
