import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BUSINESS_SETTINGS,
  PrismaBusinessSettingsRepository,
} from './PrismaBusinessSettingsRepository.js';

const row = {
  id: 'settings-1',
  businessId: 'business-1',
  ...DEFAULT_BUSINESS_SETTINGS,
  whatsapp: '6691234567',
  deliveryEnabled: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function repositoryWith(existing: typeof row | null) {
  const businessSettings = {
    findUnique: vi.fn().mockResolvedValue(existing),
    upsert: vi.fn().mockResolvedValue({ ...row, whatsapp: null }),
  };
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ businessId: 'business-1' }) },
    businessSettings,
  } as unknown as PrismaClient;
  return { repository: new PrismaBusinessSettingsRepository(prisma), businessSettings };
}

describe('configuración del negocio al leerla', () => {
  it('si ya existe la devuelve con una sola lectura, sin escribir', async () => {
    const { repository, businessSettings } = repositoryWith(row);
    const settings = await repository.getOrCreateByUserId('user-1');
    expect(settings).toMatchObject({ businessId: 'business-1', whatsapp: '6691234567' });
    expect(businessSettings.findUnique).toHaveBeenCalledWith({ where: { businessId: 'business-1' } });
    expect(businessSettings.upsert).not.toHaveBeenCalled();
  });

  it('si todavía no existe la crea con los valores por defecto', async () => {
    const { repository, businessSettings } = repositoryWith(null);
    const settings = await repository.getOrCreateByUserId('user-1');
    expect(settings).toMatchObject({ businessId: 'business-1', currency: 'MXN', whatsapp: null });
    expect(businessSettings.upsert).toHaveBeenCalledWith({
      where: { businessId: 'business-1' },
      create: { businessId: 'business-1', ...DEFAULT_BUSINESS_SETTINGS },
      update: {},
    });
  });
});
