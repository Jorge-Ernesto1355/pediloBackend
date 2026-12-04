import { OrderNotFoundError } from '../../domain/errors/OrderErrors.js';
import type { OrderRepository, OrderStatusUpdate } from '../ports/OrderRepository.js';

/** "Aceptar": el pedido por QR pasa a la comanda con su flujo normal. */
export class ApproveTableOrder {
  constructor(private readonly repository: OrderRepository) {}

  async execute(ownerUserId: string, orderId: string): Promise<OrderStatusUpdate> {
    const update = await this.repository.approve(ownerUserId, orderId);
    if (!update) throw new OrderNotFoundError();
    return update;
  }
}

/** "Rechazar" con motivo opcional que verá el comensal. No suma a la cuenta. */
export class RejectTableOrder {
  constructor(private readonly repository: OrderRepository) {}

  async execute(
    ownerUserId: string,
    orderId: string,
    reason: string | null,
  ): Promise<OrderStatusUpdate> {
    const update = await this.repository.reject(ownerUserId, orderId, reason);
    if (!update) throw new OrderNotFoundError();
    return update;
  }
}
