import { isWellFormedToken } from '@/modules/delivery/domain/deliveryTokens.js';
import type { OrderTracking } from '../../domain/orderTracking.js';
import { OrderNotFoundError } from '../../domain/errors/OrderErrors.js';
import type { OrderRepository } from '../ports/OrderRepository.js';

/** El cliente del menú público consulta su solicitud con la llave que recibió al enviarla. */
export class GetOrderTracking {
  constructor(
    private readonly repository: OrderRepository,
    /** Dirección pública del API, donde vive el enlace /r/:qrCode de reseñas. */
    private readonly publicApiUrl = 'http://localhost:3001',
  ) {}

  async execute(token: string, now = new Date()): Promise<OrderTracking> {
    // Misma respuesta para una llave mal formada o desconocida.
    if (!isWellFormedToken(token)) throw new OrderNotFoundError();
    const record = await this.repository.findTracking(token, now);
    if (!record) throw new OrderNotFoundError();
    const { googleReviewQrCode, ...tracking } = record;
    return {
      ...tracking,
      googleReviewUrl: googleReviewQrCode
        ? `${this.publicApiUrl.replace(/\/$/, '')}/r/${googleReviewQrCode}`
        : null,
    };
  }
}
