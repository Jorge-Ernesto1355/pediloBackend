import { Request, Response } from 'express';
import { GetPublicBusinessCatalog } from '../../application/useCases/GetPublicBusinessCatalog.js';
import { RecordPublicStoreVisit } from '../../application/useCases/RecordPublicStoreVisit.js';
import { businessSlugSchema } from './validators/business.schemas.js';
import { z } from 'zod';

export class PublicBusinessController {
  constructor(
    private readonly getCatalogUseCase: GetPublicBusinessCatalog,
    private readonly recordVisit: RecordPublicStoreVisit,
  ) {}

  getCatalog = async (request: Request, response: Response) => {
    const parsed = businessSlugSchema.safeParse(request.params);
    if (!parsed.success)
      // Una URL que no puede ser de ningún negocio es "no existe", como cualquier otra.
      return response
        .status(404)
        .json({ error: { code: 'PUBLIC_BUSINESS_NOT_FOUND', message: 'Business not found' } });

    try {
      const catalog = await this.getCatalogUseCase.execute(parsed.data.slug);
      if (!catalog) {
        return response.status(404).json({
          error: { code: 'PUBLIC_BUSINESS_NOT_FOUND', message: 'Business not found' },
        });
      }
      // Se abrió con una URL anterior: la mantiene apartada otro mes para este negocio.
      if (catalog.business.slug !== parsed.data.slug) {
        await this.getCatalogUseCase.recordPreviousSlugVisit(parsed.data.slug).catch((error) => {
          console.error(
            'previous_slug_visit_record_failed',
            error instanceof Error ? error.name : 'UnknownError',
          );
        });
      }
      try {
        await this.recordVisit.execute(catalog.business.id, {
          ipAddress: request.ip ?? '',
          userAgent: request.get('user-agent') ?? '',
        });
      } catch (error) {
        console.error(
          'public_store_visit_record_failed',
          error instanceof Error ? error.name : 'UnknownError',
        );
      }
      return response.json(catalog);
    } catch {
      return response.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' },
      });
    }
  };

  /** Catálogo del propio negocio para capturar órdenes. No cuenta como visita a la tienda. */
  getOwnerOrderCatalog = async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (!userId) {
      return response
        .status(401)
        .json({ error: { code: 'NOT_AUTHENTICATED', message: 'User is not authenticated' } });
    }
    try {
      const result = await this.getCatalogUseCase.executeForOwner(userId);
      if (!result) {
        return response
          .status(404)
          .json({ error: { code: 'BUSINESS_NOT_FOUND', message: 'Business not found' } });
      }
      response.setHeader('Cache-Control', 'private, no-store');
      return response.json(result);
    } catch {
      return response.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' },
      });
    }
  };

  getDiscounts = async (request: Request, response: Response) => {
    const parsed = businessSlugSchema.safeParse(request.params);
    if (!parsed.success)
      // Una URL que no puede ser de ningún negocio es "no existe", como cualquier otra.
      return response
        .status(404)
        .json({ error: { code: 'PUBLIC_BUSINESS_NOT_FOUND', message: 'Business not found' } });
    try {
      const discounts = await this.getCatalogUseCase.executeDiscounts(parsed.data.slug);
      if (!discounts)
        return response
          .status(404)
          .json({ error: { code: 'PUBLIC_BUSINESS_NOT_FOUND', message: 'Business not found' } });
      return response.json({ discounts });
    } catch {
      return response
        .status(500)
        .json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
    }
  };

  getSlugByQrCodeToken = async (request: Request, response: Response) => {
    const parsed = z
      .object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) })
      .safeParse(request.params);
    if (!parsed.success)
      return response
        .status(404)
        .json({ error: { code: 'PUBLIC_QR_NOT_FOUND', message: 'QR code not found' } });
    try {
      const slug = await this.getCatalogUseCase.executeSlugByQrCodeToken(parsed.data.token);
      if (!slug)
        return response
          .status(404)
          .json({ error: { code: 'PUBLIC_QR_NOT_FOUND', message: 'QR code not found' } });
      return response.json({ slug });
    } catch {
      return response
        .status(500)
        .json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
    }
  };
}
