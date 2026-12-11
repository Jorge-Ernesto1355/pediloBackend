import { describe, expect, it, vi } from 'vitest';
import {
  computeBusinessSetup,
  parseSetupProgress,
  type BusinessSetupFacts,
} from '../../domain/businessSetup.js';
import { BusinessNotFoundError } from '../../domain/errors/BusinessErrors.js';
import type { BusinessSetupRepository } from '../ports/BusinessSetupRepository.js';
import { GetBusinessSetup, UpdateBusinessSetupStep } from './BusinessSetupUseCases.js';

const facts = (overrides: Partial<BusinessSetupFacts> = {}): BusinessSetupFacts => ({
  hasWhatsapp: false,
  productCount: 0,
  progress: {},
  ...overrides,
});
const statuses = (f: BusinessSetupFacts) =>
  Object.fromEntries(computeBusinessSetup(f).steps.map((step) => [step.id, step.status]));

describe('computeBusinessSetup', () => {
  it('negocio recién creado: empieza por WhatsApp', () => {
    const setup = computeBusinessSetup(facts());
    expect(setup.nextStep).toBe('whatsapp');
    expect(setup.completed).toBe(false);
  });

  it('con WhatsApp pero sin productos: sigue con el menú', () => {
    expect(computeBusinessSetup(facts({ hasWhatsapp: true })).nextStep).toBe('menu');
  });

  it('con menú pero sin revisarlo: sigue con la revisión', () => {
    const setup = computeBusinessSetup(facts({ hasWhatsapp: true, productCount: 4 }));
    expect(setup.nextStep).toBe('review');
    expect(setup.productCount).toBe(4);
  });

  it('lo ya guardado no se vuelve a pedir, aunque se haga en otro orden', () => {
    expect(statuses(facts({ productCount: 2 }))).toMatchObject({
      whatsapp: 'pending',
      menu: 'done',
    });
    expect(computeBusinessSetup(facts({ productCount: 2 })).nextStep).toBe('whatsapp');
  });

  it('los pasos opcionales omitidos cuentan como terminados', () => {
    const setup = computeBusinessSetup(
      facts({ hasWhatsapp: true, productCount: 1, progress: { review: 'skipped', share: 'done' } }),
    );
    expect(setup.completed).toBe(true);
    expect(setup.nextStep).toBeNull();
    expect(setup.steps.filter((step) => step.optional).map((step) => step.id)).toEqual([
      'review',
      'share',
    ]);
  });

  it('sin WhatsApp no termina, aunque lo opcional esté hecho', () => {
    const setup = computeBusinessSetup(
      facts({ productCount: 1, progress: { review: 'done', share: 'done' } }),
    );
    expect(setup.completed).toBe(false);
  });
});

describe('parseSetupProgress', () => {
  it('ignora lo que no tiene la forma esperada', () => {
    expect(parseSetupProgress({ review: 'done', share: 'maybe', whatsapp: 'done' })).toEqual({
      review: 'done',
    });
    expect(parseSetupProgress(null)).toEqual({});
    expect(parseSetupProgress(['done'])).toEqual({});
  });
});

function repository(found: Awaited<ReturnType<BusinessSetupRepository['findByUserId']>>) {
  return {
    findByUserId: vi.fn().mockResolvedValue(found),
    saveProgress: vi.fn().mockResolvedValue(undefined),
  } satisfies BusinessSetupRepository;
}

describe('casos de uso de la configuración inicial', () => {
  it('sin negocio responde 404', async () => {
    await expect(new GetBusinessSetup(repository(null)).execute('user-1')).rejects.toBeInstanceOf(
      BusinessNotFoundError,
    );
  });

  it('marca un paso opcional y responde el estado nuevo', async () => {
    const repo = repository({
      businessId: 'biz-1',
      facts: facts({ hasWhatsapp: true, productCount: 3, progress: { review: 'done' } }),
    });
    const setup = await new UpdateBusinessSetupStep(repo).execute('user-1', 'share', 'done');
    expect(repo.saveProgress).toHaveBeenCalledWith('biz-1', { review: 'done', share: 'done' });
    expect(setup.completed).toBe(true);
  });

  it('omitir no rebaja un paso que ya estaba hecho', async () => {
    const repo = repository({
      businessId: 'biz-1',
      facts: facts({ progress: { review: 'done' } }),
    });
    await new UpdateBusinessSetupStep(repo).execute('user-1', 'review', 'skipped');
    expect(repo.saveProgress).not.toHaveBeenCalled();
  });
});
