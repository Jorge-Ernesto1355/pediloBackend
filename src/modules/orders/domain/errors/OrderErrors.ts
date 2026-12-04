import { AppError } from '@/shared/errors/app-error.js';

export class OrderBusinessNotFoundError extends AppError {
  constructor() {
    super('Business not found', 404, 'BUSINESS_NOT_FOUND');
  }
}
export class OrderBusinessAccessError extends AppError {
  constructor() {
    super('You do not have access to this business', 403, 'ORDER_BUSINESS_ACCESS_DENIED');
  }
}
export class OrderNotFoundError extends AppError {
  constructor() {
    super('Order not found', 404, 'ORDER_NOT_FOUND');
  }
}
export class OrderProductNotFoundError extends AppError {
  constructor(_productId: string) {
    super('Product is not available for this business', 400, 'ORDER_PRODUCT_NOT_AVAILABLE');
  }
}
export class OrderInvalidOptionsError extends AppError {
  constructor(_productId: string) {
    super('Selected product options are invalid', 400, 'ORDER_INVALID_OPTIONS');
  }
}
export class OrderInvalidRemovedIngredientsError extends AppError {
  constructor(_productId: string) {
    super(
      'Removed ingredients must belong to the product recipe',
      400,
      'ORDER_INVALID_REMOVED_INGREDIENTS',
    );
  }
}
export class OrderNotHandOverableError extends AppError {
  constructor(status: string) {
    super(`Order in status ${status} cannot be handed over`, 409, 'ORDER_NOT_HANDOVERABLE');
  }
}
export class OrderInvalidStatusTransitionError extends AppError {
  constructor(from: string, to: string) {
    super(`Order cannot change from ${from} to ${to}`, 409, 'ORDER_INVALID_STATUS_TRANSITION');
  }
}
/** La cuenta de la mesa ya se cerró (se cobró): sus pedidos ya no se pueden cancelar. */
export class OrderTableSessionClosedError extends AppError {
  constructor() {
    super('The table account is already closed', 409, 'ORDER_TABLE_SESSION_CLOSED');
  }
}
export class OrderNotEditableError extends AppError {
  constructor(status: string) {
    super(`Order cannot be edited while it is ${status}`, 409, 'ORDER_NOT_EDITABLE');
  }
}
/** Un pedido a domicilio conserva su modalidad: tiene dirección, envío y entrega propios. */
export class OrderDeliveryFulfillmentLockedError extends AppError {
  constructor() {
    super(
      'A home delivery order cannot change its fulfillment type',
      409,
      'ORDER_DELIVERY_FULFILLMENT_LOCKED',
    );
  }
}
export class OrderVersionConflictError extends AppError {
  readonly details: { expectedVersion: number; currentVersion: number };

  constructor(expectedVersion: number, currentVersion: number) {
    super('The order was modified by another user', 409, 'ORDER_VERSION_CONFLICT');
    this.details = { expectedVersion, currentVersion };
  }
}
export class OrderCustomerNotFoundError extends AppError {
  constructor() {
    super('Customer is not available for this business', 400, 'ORDER_CUSTOMER_NOT_AVAILABLE');
  }
}
export class OrderPriceChangedError extends AppError {
  readonly details: { expectedSubtotal: number; currentSubtotal: number; difference: number };

  constructor(expectedSubtotal: number, currentSubtotal: number) {
    super('The order price changed while checking out', 409, 'ORDER_PRICE_CHANGED');
    this.details = {
      expectedSubtotal,
      currentSubtotal,
      difference: Math.round((currentSubtotal - expectedSubtotal) * 100) / 100,
    };
  }
}

export class OrderTransferUnavailableError extends AppError {
  constructor() {
    super(
      'Transfer payments are not available for this restaurant',
      400,
      'PAYMENT_CARD_UNAVAILABLE',
    );
  }
}

/** Un pedido de mesa se sirve en la mesa: no cambia a "para llevar". */
export class OrderTableFulfillmentLockedError extends AppError {
  constructor() {
    super('Un pedido de mesa es para comer aquí.', 409, 'ORDER_TABLE_FULFILLMENT_LOCKED');
  }
}
