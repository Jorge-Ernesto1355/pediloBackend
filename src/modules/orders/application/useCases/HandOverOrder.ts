import { OrderNotFoundError } from '../../domain/errors/OrderErrors.js';
import type { OrderRepository } from '../ports/OrderRepository.js';

/** Tablero de cocina: "Entregar pedido". El pedido sigue READY y sale de la vista activa. */
export class HandOverOrder {
  constructor(private readonly repository: OrderRepository) {}

  async execute(ownerUserId: string, orderId: string, handedOverAt?: Date) {
    const order = await this.repository.handOver(ownerUserId, orderId, handedOverAt);
    if (!order) throw new OrderNotFoundError();
    return order;
  }
}
