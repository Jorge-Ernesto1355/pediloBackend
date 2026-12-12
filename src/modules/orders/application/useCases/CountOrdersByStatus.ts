import { OrderRepository } from '../ports/OrderRepository.js';
import { OrderStatusCountsDTO } from '../dto/OrderDTO.js';

export class CountOrdersByStatus {
  constructor(private readonly repository: OrderRepository) {}
  execute(ownerUserId: string, input: OrderStatusCountsDTO) {
    return this.repository.statusCounts(ownerUserId, input);
  }
}
