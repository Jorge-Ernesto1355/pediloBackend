import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { GetPublicBusinessCatalog } from '../../application/useCases/GetPublicBusinessCatalog.js';
import { RecordPublicStoreVisit } from '../../application/useCases/RecordPublicStoreVisit.js';
import { PublicBusinessController } from './PublicBusinessController.js';

describe('PublicBusinessController catalog visit recording', () => {
  const catalog = { business: { id: 'business-1', slug: 'tacos' }, menus: [] };

  function setup(result: unknown) {
    const getCatalog = {
      execute: vi.fn().mockResolvedValue(result),
      executeSlugByQrCodeToken: vi.fn(),
      executeForOwner: vi.fn(),
      recordPreviousSlugVisit: vi.fn().mockResolvedValue(undefined),
    };
    const recordVisit = { execute: vi.fn().mockResolvedValue(true) };
    const controller = new PublicBusinessController(
      getCatalog as unknown as GetPublicBusinessCatalog,
      recordVisit as unknown as RecordPublicStoreVisit,
    );
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockReturnThis(),
    } as unknown as Response;
    const request = {
      params: { slug: 'tacos' },
      ip: '192.0.2.17',
      get: vi.fn().mockReturnValue('Mozilla/5.0 Chrome'),
    } as unknown as Request;
    return { controller, getCatalog, recordVisit, response, request };
  }

  it('records one visit for a successfully loaded public catalog', async () => {
    const { controller, recordVisit, response, request } = setup(catalog);
    await controller.getCatalog(request, response);
    expect(recordVisit.execute).toHaveBeenCalledWith('business-1', {
      ipAddress: '192.0.2.17',
      userAgent: 'Mozilla/5.0 Chrome',
    });
    expect(response.json).toHaveBeenCalledWith(catalog);
  });

  it('does not record an unknown store or any other route traffic', async () => {
    const { controller, recordVisit, response, request } = setup(null);
    await controller.getCatalog(request, response);
    expect(recordVisit.execute).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(404);
  });

  it('serves the catalog if visit tracking is temporarily unavailable', async () => {
    const { controller, recordVisit, response, request } = setup(catalog);
    recordVisit.execute.mockRejectedValue(new Error('database unavailable'));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await controller.getCatalog(request, response);
    expect(response.json).toHaveBeenCalledWith(catalog);
    expect(errorLog).toHaveBeenCalledWith('public_store_visit_record_failed', 'Error');
    errorLog.mockRestore();
  });

  it('resolves a permanent QR token to the current business slug', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    getCatalog.executeSlugByQrCodeToken.mockResolvedValue('tacos-nuevo-slug');
    request.params = { token: 'c12345678901234567890123' };

    await controller.getSlugByQrCodeToken(request, response);

    expect(getCatalog.executeSlugByQrCodeToken).toHaveBeenCalledWith('c12345678901234567890123');
    expect(response.json).toHaveBeenCalledWith({ slug: 'tacos-nuevo-slug' });
  });

  it('returns a safe 404 for an invalid or unknown permanent QR token', async () => {
    const { controller, getCatalog, response, request } = setup(null);
    getCatalog.executeSlugByQrCodeToken.mockResolvedValue(null);
    request.params = { token: 'not-a-valid-token' };

    await controller.getSlugByQrCodeToken(request, response);

    expect(getCatalog.executeSlugByQrCodeToken).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(404);
  });

  it('serves the owner order catalog without counting it as a store visit', async () => {
    const { controller, getCatalog, recordVisit, response, request } = setup(catalog);
    const ownerCatalog = { catalog, discounts: [] };
    getCatalog.executeForOwner.mockResolvedValue(ownerCatalog);
    request.user = { id: 'user-1', name: 'Ana', email: 'ana@example.com' };

    await controller.getOwnerOrderCatalog(request, response);

    expect(getCatalog.executeForOwner).toHaveBeenCalledWith('user-1');
    expect(recordVisit.execute).not.toHaveBeenCalled();
    expect(response.json).toHaveBeenCalledWith(ownerCatalog);
  });

  it('returns 404 for the owner order catalog when the user has no business', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    getCatalog.executeForOwner.mockResolvedValue(null);
    request.user = { id: 'user-1', name: 'Ana', email: 'ana@example.com' };

    await controller.getOwnerOrderCatalog(request, response);

    expect(response.status).toHaveBeenCalledWith(404);
  });

  it('abre el menú aunque la URL venga con mayúsculas', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    request.params = { slug: 'Tacos' };
    await controller.getCatalog(request, response);
    expect(getCatalog.execute).toHaveBeenCalledWith('tacos');
  });

  it('abrir el menú con una URL anterior la mantiene apartada otro mes', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    request.params = { slug: 'tacos-viejo' };
    await controller.getCatalog(request, response);
    expect(getCatalog.recordPreviousSlugVisit).toHaveBeenCalledWith('tacos-viejo');
    expect(response.json).toHaveBeenCalledWith(catalog);
  });

  it('con la URL actual no toca las anteriores, y un fallo al registrar no rompe el menú', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    await controller.getCatalog(request, response);
    expect(getCatalog.recordPreviousSlugVisit).not.toHaveBeenCalled();

    getCatalog.recordPreviousSlugVisit.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    request.params = { slug: 'tacos-viejo' };
    await controller.getCatalog(request, response);
    expect(response.json).toHaveBeenLastCalledWith(catalog);
  });

  it('una URL que no puede ser de ningún negocio responde 404 sin consultar', async () => {
    const { controller, getCatalog, response, request } = setup(catalog);
    request.params = { slug: "x' OR 1=1 --" };
    await controller.getCatalog(request, response);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(getCatalog.execute).not.toHaveBeenCalled();
  });
});
