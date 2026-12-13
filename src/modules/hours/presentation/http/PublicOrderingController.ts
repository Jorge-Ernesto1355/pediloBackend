import type { Request, Response, NextFunction } from 'express';
import type { OrderingHoursView } from '../../application/useCases/hoursUseCases.js';
import { toPublicMenuOrderingDTO } from './orderingDTO.js';

export class PublicOrderingController {
  constructor(
    private readonly hours: { statusFor(id: string): Promise<OrderingHoursView | null> },
  ) {}

  show = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const businessId = String(request.params.businessId ?? '');
      const view = await this.hours.statusFor(businessId);
      response.setHeader('Cache-Control', 'no-store');
      if (!view) {
        response.status(404).json({
          error: { code: 'BUSINESS_NOT_FOUND', message: 'No encontramos este negocio.' },
        });
        return;
      }
      response.json({ ordering: toPublicMenuOrderingDTO(view) });
    } catch (error) {
      next(error);
    }
  };
}
