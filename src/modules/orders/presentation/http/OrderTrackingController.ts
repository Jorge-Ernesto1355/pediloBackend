import type { Request, Response } from 'express';
import type { GetOrderTracking } from '../../application/useCases/GetOrderTracking.js';
import { trackingTokenSchema } from './order.schemas.js';

/** Público: el cliente del menú consulta si su solicitud fue aceptada o rechazada. */
export class OrderTrackingController {
  constructor(private readonly getTracking: GetOrderTracking) {}

  show = (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const params = trackingTokenSchema.safeParse(req.params);
    if (!params.success)
      return res
        .status(404)
        .json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' } });
    return this.getTracking
      .execute(params.data.token)
      .then((tracking) => res.json({ tracking }))
      .catch((error: unknown) => {
        const statusCode =
          error && typeof error === 'object' && 'statusCode' in error
            ? Number(error.statusCode)
            : 500;
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String(error.code)
            : 'INTERNAL_ERROR';
        if (statusCode >= 500) console.error(error);
        res.status(statusCode).json({
          error: {
            code,
            message: statusCode >= 500 ? 'Unexpected error' : (error as Error).message,
          },
        });
      });
  };
}
