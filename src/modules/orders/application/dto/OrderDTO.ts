import {
  OrderFulfillmentType,
  OrderPaymentMethod,
  OrderStatus,
} from '../../domain/entities/Order.js';

export interface CreateOrderDTO {
  customer: { name: string | null; phone: string | null };
  /**
   * Solo pedidos del personal tomados sin internet: cuándo se tomó (ver placedAtFromAge). El
   * pedido y su primer estado se guardan con esta hora en vez de la hora en que llegó.
   */
  placedAt?: Date;
  items: {
    productId: string;
    quantity: number;
    optionIds?: string[];
    comboChoiceIds?: string[];
    /** Ingredientes de la receta del producto que se quitan en este renglón. */
    removedIngredientIds?: string[];
    /** Comentario de cocina del renglón ("semi dorado"). */
    notes?: string;
    expectedUnitPrice?: number;
    expected_unit_price?: number;
  }[];
  fulfillmentType?: OrderFulfillmentType;
  notes?: string | null;
  ignoreCustomerDiscount?: boolean;
  expectedSubtotal?: number;
  expected_total?: number;
  expectedTotal?: number;
  acceptPriceChange?: boolean;
  paymentMethod?: OrderPaymentMethod;
  /** Solo pedidos públicos a domicilio. */
  delivery?: {
    /** Opcionales: el pin (latitude/longitude) es lo único obligatorio. */
    address?: string | null;
    neighborhood?: string | null;
    reference?: string | null;
    latitude: number;
    longitude: number;
  };
  /** Envío que vio el cliente; el servidor lo recalcula y debe coincidir. */
  expectedDeliveryFee?: number;
  /**
   * Pedido público: canje del premio de lealtad con la llave de la tarjeta (nunca con el
   * teléfono). `expectedDiscount` es el descuento que vio el cliente; debe coincidir.
   */
  loyalty?: { cardToken: string; rewardId: string; expectedDiscount: number };
  /** Pedido del restaurante ("Nueva orden"): premio del cliente elegido a aplicar. */
  loyaltyRewardId?: string;
  /** Pedido del mesero para una mesa: entra ya aceptado a la cuenta abierta de la mesa. */
  tableId?: string;
  /** Solo "Nueva orden": el personal quita el cobro de desechables. */
  packagingWaived?: boolean;
}
/** Filtros de los conteos de la comanda: los de la lista, sin estado ni paginación. */
export type OrderStatusCountsDTO = Pick<
  ListOrdersDTO,
  'businessId' | 'search' | 'period' | 'groupTables'
>;

export interface ListOrdersDTO {
  businessId: string;
  status?: OrderStatus;
  search?: string;
  period?: 'today' | '7d' | '30d' | 'lastMonth';
  page: number;
  limit: number;
  summary?: boolean;
  /** Pedidos de una cuenta de mesa (detalle de la mesa en el panel). */
  tableSessionId?: string;
  /**
   * Comanda: junta en una sola tarjeta todos los pedidos (rondas) de una cuenta de mesa.
   * Solo aplica sin filtro de estado o con Por aceptar / Pendientes / En preparación / Listas.
   */
  groupTables?: boolean;
  /**
   * Tablero de cocina: pedidos activos (PENDING, PREPARING y READY aún no entregados), del
   * más antiguo al más reciente. Ignora `status` y `groupTables`.
   */
  kitchen?: boolean;
  /**
   * Solicitudes de clientes (menú público y QR de mesa). pending: por aceptar, de la más
   * antigua a la más reciente · approved / rejected: ya respondidas, la decisión más reciente
   * primero. Ignora `status`, `groupTables` y `kitchen`.
   */
  requests?: 'pending' | 'approved' | 'rejected';
}

export interface UpdateOrderDTO {
  expectedVersion: number;
  customerId?: string | null;
  fulfillmentType?: OrderFulfillmentType;
  paymentMethod?: OrderPaymentMethod;
  /** El personal quita (true) o vuelve a cobrar (false) los desechables. */
  packagingWaived?: boolean;
  items: {
    id?: string;
    productId: string;
    quantity: number;
    optionIds?: string[];
    comboChoiceIds?: string[];
    /** Omitido en un renglón existente: se conservan los ingredientes que ya se quitaron. */
    removedIngredientIds?: string[];
    /** Omitido en un renglón existente: se conserva su comentario. Vacío lo borra. */
    notes?: string;
  }[];
}
