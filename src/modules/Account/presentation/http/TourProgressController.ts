import { NextFunction, Request, RequestHandler, Response } from 'express';
import { TourProgressService } from '@/modules/auth/application/services/TourProgressService.js';
import { completeTourSchema, tourParamsSchema } from './validators/tour.schemas.js';

export class TourProgressController {
  constructor(private readonly tours: TourProgressService) {}

  // Express 4 no atrapa errores de handlers async: sin esto, un fallo de la base de datos deja
  // la petición colgada en lugar de llegar al errorHandler global.
  private static safe(
    handler: (request: Request, response: Response) => Promise<unknown>,
  ): RequestHandler {
    return (request: Request, response: Response, next: NextFunction) => {
      handler(request, response).catch(next);
    };
  }

  get = TourProgressController.safe(async (request, response) => {
    const progress = await this.tours.get(this.userId(request));
    if (!progress)
      return response.status(404).json({ success: false, message: 'Account not found' });
    return response.status(200).json({ success: true, data: { tours: progress } });
  });

  complete = TourProgressController.safe(async (request, response) => {
    const params = tourParamsSchema.safeParse(request.params);
    if (!params.success)
      return response.status(404).json({ success: false, message: 'Tour not found' });
    const body = completeTourSchema.safeParse(request.body);
    if (!body.success)
      return response.status(400).json({ success: false, error: body.error.flatten() });

    const version = await this.tours.complete(
      this.userId(request),
      params.data.tour,
      body.data.version,
    );
    return response.status(200).json({ success: true, data: { tour: params.data.tour, version } });
  });

  private userId(request: Request): string {
    if (!request.user?.id) throw new Error('Authenticated user is missing');
    return request.user.id;
  }
}
