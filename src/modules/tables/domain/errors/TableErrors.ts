import { AppError } from '@/shared/errors/app-error.js';

/*
 * Errores de mesas: mensajes breves en español, sin detalles internos (nunca tokens).
 */

export class TableBusinessNotFoundError extends AppError {
  constructor() {
    super('No encontramos tu negocio.', 404, 'BUSINESS_NOT_FOUND');
  }
}

/** Misma respuesta si la mesa no existe, ya se eliminó o es de otro restaurante. */
export class TableNotFoundError extends AppError {
  constructor() {
    super('No encontramos esta mesa.', 404, 'TABLE_NOT_FOUND');
  }
}

/** Fecha inválida o futura para el resumen del día de una mesa. */
export class TableDayInvalidError extends AppError {
  constructor() {
    super('Elige un día válido (hoy o anterior).', 400, 'TABLE_DAY_INVALID');
  }
}

export class TableNumberTakenError extends AppError {
  readonly details: { numbers: number[] };

  constructor(numbers: number[]) {
    const sorted = [...numbers].sort((a, b) => a - b);
    super(
      sorted.length === 1
        ? `Ya tienes una mesa ${sorted[0]}.`
        : `Ya tienes las mesas ${sorted.join(', ')}.`,
      409,
      'TABLE_NUMBER_TAKEN',
    );
    this.details = { numbers: sorted };
  }
}

export class TableLimitReachedError extends AppError {
  readonly details: { max: number };

  constructor(max: number) {
    super(`Puedes tener hasta ${max} mesas.`, 409, 'TABLE_LIMIT_REACHED');
    this.details = { max };
  }
}

/** La cuenta no se puede cerrar mientras haya pedidos por aceptar o en cocina. */
export class TableSessionHasActiveOrdersError extends AppError {
  readonly details: { pendingApproval: number; inKitchen: number };

  constructor(pendingApproval: number, inKitchen: number) {
    super(
      pendingApproval > 0
        ? 'Acepta o rechaza los pedidos pendientes antes de cerrar la cuenta.'
        : 'Hay pedidos en cocina. Márcalos como listos o cancélalos antes de cerrar la cuenta.',
      409,
      'TABLE_SESSION_HAS_ACTIVE_ORDERS',
    );
    this.details = { pendingApproval, inKitchen };
  }
}

export class TableSessionNotOpenError extends AppError {
  constructor() {
    super('Esta mesa no tiene una cuenta abierta.', 409, 'TABLE_SESSION_NOT_OPEN');
  }
}

/**
 * El comensal ya no puede pedir con esta sesión (la cuenta se cerró o la sesión no es de
 * esta mesa). Misma respuesta en todos los casos; el navegador pide una sesión nueva.
 */
export class DinerSessionInvalidError extends AppError {
  constructor() {
    super('Vuelve a escanear el QR de tu mesa para seguir pidiendo.', 401, 'DINER_SESSION_INVALID');
  }
}

export class TableHasOpenSessionError extends AppError {
  constructor() {
    super('Cierra la cuenta de esta mesa antes de eliminarla.', 409, 'TABLE_HAS_OPEN_SESSION');
  }
}

/** El comensal ya tiene el máximo de pedidos esperando al mesero. */
export class DinerPendingLimitError extends AppError {
  readonly details: { max: number };

  constructor(max: number) {
    super(
      `Tienes ${max} pedidos esperando confirmación; espera a que el mesero los acepte.`,
      409,
      'DINER_PENDING_LIMIT',
    );
    this.details = { max };
  }
}

/** La mesa ya tiene demasiados pedidos esperando al mesero (sumando a todos sus comensales). */
export class TablePendingLimitError extends AppError {
  constructor() {
    super(
      'Tu mesa tiene varios pedidos esperando confirmación; espera a que el mesero los revise.',
      409,
      'TABLE_PENDING_LIMIT',
    );
  }
}

/** Misma respuesta si el pedido no existe o es de otro comensal. */
export class DinerOrderNotFoundError extends AppError {
  constructor() {
    super('No encontramos este pedido.', 404, 'ORDER_NOT_FOUND');
  }
}

export class DinerOrderNotCancellableError extends AppError {
  constructor() {
    super(
      'Este pedido ya no se puede cancelar: el mesero ya lo revisó.',
      409,
      'ORDER_NOT_CANCELLABLE',
    );
  }
}

/** Ya se llamó hace poco: Retry-After con los segundos restantes. */
export class TableCallCooldownError extends AppError {
  readonly details: { retryAfterSeconds: number };

  constructor(retryAfterSeconds: number) {
    super(
      `Ya avisamos al mesero hace un momento. Podrás llamar de nuevo en ${retryAfterSeconds} segundos.`,
      429,
      'RATE_LIMITED',
    );
    this.details = { retryAfterSeconds };
  }
}

export class TableCallNotFoundError extends AppError {
  constructor() {
    super('No encontramos este aviso.', 404, 'TABLE_CALL_NOT_FOUND');
  }
}

export class TableMoveSameTableError extends AppError {
  constructor() {
    super('Ya estás en esta mesa.', 400, 'TABLE_MOVE_SAME_TABLE');
  }
}

export class TableCapacityExceededError extends AppError {
  readonly details: { capacity: number; partySize: number };

  constructor(capacity: number, partySize: number) {
    super(
      `Esa mesa es para ${capacity} ${capacity === 1 ? 'persona' : 'personas'}; ustedes son ${partySize}.`,
      409,
      'TABLE_CAPACITY_EXCEEDED',
    );
    this.details = { capacity, partySize };
  }
}

/** La mesa destino se ocupó mientras el comensal elegía: vuelve a ver las opciones. */
export class TableNotFreeError extends AppError {
  constructor() {
    super('Esa mesa se acaba de ocupar. Elige otra.', 409, 'TABLE_NOT_FREE');
  }
}

export class MoveRequestPendingError extends AppError {
  constructor() {
    super(
      'Ya pediste cambiarte de mesa; espera a que el mesero responda.',
      409,
      'MOVE_REQUEST_PENDING',
    );
  }
}

export class MoveRequestNotFoundError extends AppError {
  constructor() {
    super('No encontramos esta solicitud de cambio de mesa.', 404, 'MOVE_REQUEST_NOT_FOUND');
  }
}

export class MoveRequestNotPendingError extends AppError {
  constructor() {
    super('Esta solicitud ya fue respondida.', 409, 'MOVE_REQUEST_NOT_PENDING');
  }
}

/** La sesión del comensal ahora pertenece a otra mesa (se cambió). */
export class DinerMovedError extends AppError {
  readonly details: { tableNumber: number; qrToken: string };

  constructor(tableNumber: number, qrToken: string) {
    super(`Te cambiaste a la mesa ${tableNumber}.`, 409, 'DINER_MOVED');
    this.details = { tableNumber, qrToken };
  }
}

/** "Unir cuentas" necesita que la mesa destino tenga una cuenta abierta. */
export class TableNotOccupiedError extends AppError {
  constructor() {
    super(
      'Esa mesa está libre: mueve la cuenta completa en lugar de unirla.',
      409,
      'TABLE_NOT_OCCUPIED',
    );
  }
}

export class TableMoveNothingSelectedError extends AppError {
  constructor() {
    super('Elige al menos un pedido o comensal para mover.', 400, 'TABLE_MOVE_NOTHING_SELECTED');
  }
}

/** Algún pedido o comensal elegido ya no está en la cuenta de esta mesa. */
export class TableMoveSelectionChangedError extends AppError {
  constructor() {
    super(
      'La cuenta cambió mientras elegías. Revisa los pedidos e intenta de nuevo.',
      409,
      'TABLE_MOVE_SELECTION_CHANGED',
    );
  }
}

/** "El mesero debe activar la mesa": la cuenta no se abre con un pedido del QR. */
export class TableNotActiveError extends AppError {
  constructor() {
    super('Pide al mesero que active tu mesa para empezar a pedir.', 409, 'TABLE_NOT_ACTIVE');
  }
}
