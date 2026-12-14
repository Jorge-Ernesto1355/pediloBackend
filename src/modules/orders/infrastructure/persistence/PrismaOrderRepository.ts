import { randomUUID } from 'node:crypto';
import {
  OrderSource as PrismaOrderSource,
  OrderPaymentMethod as PrismaOrderPaymentMethod,
  OrderStatus as PrismaOrderStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import {
  Order,
  OrderProps,
  OrderSource,
  OrderStatus,
  OrderPaymentMethod,
} from '../../domain/entities/Order.js';
import {
  CreateOrderDTO,
  ListOrdersDTO,
  OrderStatusCountsDTO,
  UpdateOrderDTO,
} from '../../application/dto/OrderDTO.js';
import {
  OrderListEntry,
  OrderRepository,
  OrderStatusChangeOptions,
  OrderStatusTimings,
  OrderStatusUpdate,
} from '../../application/ports/OrderRepository.js';
import {
  OrderBusinessNotFoundError,
  OrderBusinessAccessError,
  OrderInvalidOptionsError,
  OrderInvalidRemovedIngredientsError,
  OrderNotHandOverableError,
  OrderInvalidStatusTransitionError,
  OrderProductNotFoundError,
  OrderPriceChangedError,
  OrderTransferUnavailableError,
  OrderNotFoundError,
  OrderNotEditableError,
  OrderDeliveryFulfillmentLockedError,
  OrderTableFulfillmentLockedError,
  OrderVersionConflictError,
  OrderCustomerNotFoundError,
  OrderTableSessionClosedError,
} from '../../domain/errors/OrderErrors.js';
import { normalizePhone } from '@/shared/validation/phone.js';
import { getBusinessPeriodRange } from '@/shared/time/business-period.js';
import { orderEventHub } from '../sse/OrderEventHub.js';
import { calculateCustomerDiscountAmount } from '@/modules/CustomerDiscount/domain/discountMath.js';
import { CustomerDiscountApplicationFailedError } from '@/modules/CustomerDiscount/domain/CustomerDiscountErrors.js';
import { CustomerDisabledError } from '@/modules/Customer/domain/errors/CustomerErrors.js';
import { resolveComboSelections } from '../../domain/comboSelection.js';
import { isStatusChangeAllowed } from '../../domain/statusTransitions.js';
import { trackingStateOf, type OrderTrackingRecord } from '../../domain/orderTracking.js';
import { canRateOrder } from '@/modules/feedback/domain/orderFeedback.js';
import { generateToken, hashToken } from '@/modules/delivery/domain/deliveryTokens.js';
import {
  publicTrackingTokenFor,
  storedPublicIdempotencyKey,
} from '@/modules/orders/domain/publicOrderKeys.js';
import {
  removableIngredientsOf,
  resolveRemovedIngredients,
  type RemovedIngredient,
} from '../../domain/removedIngredients.js';
import { normalizeItemNote } from '../../domain/itemNotes.js';
import { packagingApplies, packagingFee, packagingUnitPrice } from '../../domain/packaging.js';
import { bestDiscountFor, priceWithDiscount } from '@/modules/Discount/domain/pricing.js';
import {
  assertStockAvailable,
  loadInventorySettings,
  consumeStockForOrder,
  returnStockForOrder,
} from '@/modules/inventory/infrastructure/persistence/stockLedger.js';
import type { StockAlertNotice } from '@/modules/inventory/domain/stock.js';
import { publishStockAlerts } from '@/modules/inventory/infrastructure/stockAlertPublisher.js';
import { confirmDeliveryQuote } from '@/modules/delivery/domain/deliverySettings.js';
import {
  ORDER_CREATE_DB_RETRIES,
  isTransientDbError,
  orderCreateRetryDelayMs,
} from './transientDbError.js';
import { orderedIds } from './orderedIds.js';
import { saveOrderCustomer } from './orderCustomer.js';
import { DeliveryDestinationInvalidError } from '@/modules/delivery/domain/errors/DeliveryErrors.js';
import { loadDeliverySettings } from '@/modules/delivery/infrastructure/persistence/PrismaDeliverySettingsRepository.js';
import { OFFER_TTL_MS } from '@/modules/delivery/domain/deliveryTokens.js';
import {
  calculateRewardDiscount,
  orderStampBlocker,
  REWARD_ITEM_OPTION,
  round2,
} from '@/modules/loyalty/domain/loyaltyRules.js';
import {
  LoyaltyRewardChangedError,
  LoyaltyRewardUnavailableError,
} from '@/modules/loyalty/domain/errors/LoyaltyErrors.js';
import {
  autoStampOrderInTx,
  availableRewardProduct,
  ensureCardInTx,
  loadProgramRow,
  lockRewardForRedemption,
  markRewardRedeemedInTx,
  onOrderBackToKitchenInTx,
  onOrderCancelledInTx,
} from '@/modules/loyalty/infrastructure/persistence/loyaltyLedger.js';
import type { OrderStatusLoyalty } from '../../application/ports/OrderRepository.js';
import { prepareTableOrderInTx } from '@/modules/tables/infrastructure/persistence/tableSessionLedger.js';
import {
  DinerOrderNotCancellableError,
  DinerOrderNotFoundError,
  DinerPendingLimitError,
  TablePendingLimitError,
} from '@/modules/tables/domain/errors/TableErrors.js';

/** Pedido ligado a una mesa (servicio en mesa). */
type TableOrderTarget = { tableId: string; dinerSessionId?: string };

/** Lo que hace falta de cada producto para validar y cobrar un pedido. */
const orderProductInclude = {
  category: { select: { menuId: true, packagingPrice: true } },
  optionGroups: { include: { options: true } },
  globalOptionGroups: { include: { group: { include: { options: true } } } },
  comboOptionGroups: { include: { products: { include: { product: true } } } },
  comboIncludes: { include: { product: true } },
  recipeItems: {
    select: { ingredientId: true, ingredient: { select: { name: true } } },
  },
  recipeTemplates: {
    select: {
      template: {
        select: {
          recipeItems: {
            select: { ingredientId: true, ingredient: { select: { name: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.ProductInclude;

const orderInclude = {
  table: { select: { id: true, number: true } },
  items: {
    orderBy: { id: 'asc' as const },
    include: {
      options: { orderBy: { id: 'asc' as const } },
      removedIngredients: { orderBy: { name: 'asc' as const } },
    },
  },
  statusHistory: { orderBy: { createdAt: 'asc' as const } },
  // Estado de la entrega a domicilio para la comanda. Solo el repartidor de ESTA entrega.
  delivery: {
    select: {
      status: true,
      offerExpiresAt: true,
      acceptedAt: true,
      handedOffAt: true,
      deliveredAt: true,
      failedAt: true,
      cancelledAt: true,
      failureReason: true,
      foodTotal: true,
      deliveryFee: true,
      paymentMethod: true,
      amountCourierAdvances: true,
      amountCourierCollects: true,
      courier: { select: { name: true, phone: true } },
    },
  },
  // Tarjeta de lealtad: premio canjeado (copia) y sello vigente de este pedido.
  loyaltyReward: {
    select: {
      id: true,
      rewardType: true,
      rewardValue: true,
      rewardLabel: true,
      rewardProductId: true,
      status: true,
      redeemedOrderId: true,
    },
  },
  loyaltyStamps: {
    where: { voidedAt: null },
    take: 1,
    select: { id: true, position: true, source: true, createdAt: true },
  },
};

export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getEventsRestaurantId(ownerUserId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: {
        businessId: true,
        business: {
          select: {
            members: {
              where: { userId: ownerUserId, role: 'OWNER' },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });
    if (!user?.businessId || !user.business?.members.length) return null;
    return user.businessId;
  }

  async create(businessId: string, input: CreateOrderDTO, idempotencyKey?: string): Promise<Order> {
    if (!idempotencyKey) return this.createWithSource(businessId, input, 'PUBLIC');
    // Menú público con llave: se guarda su hash y el token de seguimiento sale de la llave, así
    // un reintento que encuentra el pedido ya guardado recibe el mismo token (publicOrderKeys).
    return this.createWithSource(
      businessId,
      input,
      'PUBLIC',
      storedPublicIdempotencyKey(idempotencyKey),
      undefined,
      undefined,
      publicTrackingTokenFor(idempotencyKey),
    );
  }

  async createForRestaurant(
    ownerUserId: string,
    businessId: string,
    input: CreateOrderDTO,
    idempotencyKey?: string,
  ): Promise<Order> {
    // El acceso se revisa a la vez que se leen el negocio y los productos (no antes): con la
    // base de datos lejos, cada consulta en fila suma un viaje de ida y vuelta.
    const authorize = async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: ownerUserId },
        select: { businessId: true },
      });
      if (!user?.businessId) throw new OrderBusinessNotFoundError();
      if (user.businessId !== businessId) throw new OrderBusinessAccessError();
    };
    return this.createWithSource(
      businessId,
      input,
      'RESTAURANT',
      idempotencyKey,
      ownerUserId,
      input.tableId ? { tableId: input.tableId } : undefined,
      undefined,
      authorize,
    );
  }

  async createForTable(
    businessId: string,
    table: { tableId: string; dinerSessionId: string },
    input: CreateOrderDTO,
    idempotencyKey?: string,
  ): Promise<Order> {
    return this.createWithSource(
      businessId,
      // El comensal de mesa no se registra: nunca hay cliente, premio ni domicilio.
      {
        ...input,
        customer: { name: null, phone: null },
        fulfillmentType: 'DINE_IN',
        paymentMethod: 'CASH',
        delivery: undefined,
        expectedDeliveryFee: undefined,
        loyalty: undefined,
        loyaltyRewardId: undefined,
        tableId: undefined,
      },
      'PUBLIC',
      idempotencyKey,
      undefined,
      table,
    );
  }

  private async createWithSource(
    businessId: string,
    input: CreateOrderDTO,
    source: PrismaOrderSource,
    idempotencyKey?: string,
    actorUserId?: string,
    table?: TableOrderTarget,
    /** Menú público con llave: token de seguimiento derivado de ella (ver `create`). */
    creatorTrackingToken?: string,
    /** Revisa que quien crea el pedido pueda hacerlo; corre junto con las lecturas. */
    authorize?: () => Promise<void>,
    dbRetry = 0,
  ): Promise<Order> {
    // Todo lo que solo se LEE va antes de la transacción y en paralelo: un viaje a la base de
    // datos en lugar de uno por consulta. Lo que decide el pedido (número, cliente, stock,
    // mesa, premios) sigue dentro de la transacción. Postgres lee con READ COMMITTED: dentro o
    // fuera de la transacción estas lecturas ven lo mismo.
    const now = new Date();
    const [existing, business, products, menuDiscounts, inventorySettings] = await Promise.all([
      idempotencyKey
        ? this.prisma.order.findUnique({
            where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
            include: orderInclude,
          })
        : null,
      this.prisma.business.findUnique({
        where: { id: businessId },
        select: {
          id: true,
          name: true,
          paymentCard: { where: { isActive: true } },
          settings: { select: { packagingEnabled: true } },
        },
      }),
      this.prisma.product.findMany({
        where: {
          id: { in: input.items.map((item) => item.productId) },
          businessId,
          isAvailable: true,
        },
        include: orderProductInclude,
      }),
      this.prisma.discount?.findMany
        ? this.prisma.discount.findMany({
            where: {
              businessId,
              status: 'ACTIVE',
              startsAt: { lte: now },
              endsAt: { gt: now },
            },
            include: { products: true, categories: true, menus: true },
          })
        : [],
      // Bloqueo por inventario (solo pedidos del menú público): la configuración se lee aquí,
      // junto con lo demás, y no como una consulta más dentro de la transacción.
      source === 'PUBLIC' ? loadInventorySettings(this.prisma, businessId) : null,
      authorize?.(),
    ]);
    if (existing) return this.replayCreated(existing, businessId, creatorTrackingToken);
    if (!business) throw new OrderBusinessNotFoundError();
    if (input.paymentMethod === 'TRANSFER' && !business.paymentCard) {
      throw new OrderTransferUnavailableError();
    }
    let created: {
      id: string;
      createdAt: Date;
      loyaltyCardToken: string | null;
      trackingToken: string | null;
    };
    try {
      created = await this.prisma.$transaction(
        async (tx) => {
          // Servicio en mesa: bloquea la mesa y abre (o reutiliza) su cuenta en esta misma
          // transacción; nunca queda un pedido de mesa sin cuenta ni dos cuentas abiertas.
          const tableOrder = table
            ? await prepareTableOrderInTx(tx, {
                businessId,
                tableId: table.tableId,
                dinerSessionId: table.dinerSessionId ?? null,
                staffUserId: source === 'PUBLIC' ? null : (actorUserId ?? null),
                now: new Date(),
              })
            : null;
          // Lo que pide un cliente (menú público o QR de mesa) espera a que el restaurante lo
          // acepte antes de entrar a cocina; lo que captura el personal entra ya aceptado.
          const initialStatus: PrismaOrderStatus =
            source === 'PUBLIC' ? 'PENDING_APPROVAL' : 'PENDING';
          // Menú público (link): el cliente sigue su solicitud con esta llave.
          const trackingToken =
            source === 'PUBLIC' && !tableOrder ? (creatorTrackingToken ?? generateToken()) : null;
          // Desechables: solo para llevar / a domicilio y si el negocio los cobra.
          const chargesPackaging = packagingApplies({
            enabled: business.settings?.packagingEnabled ?? false,
            fulfillmentType: tableOrder ? 'DINE_IN' : (input.fulfillmentType ?? 'DINE_IN'),
            isTableOrder: Boolean(tableOrder),
          });
          const packagingWaived =
            source === 'RESTAURANT' && chargesPackaging && input.packagingWaived === true;
          const productMap = new Map(products.map((product) => [product.id, product]));
          const items: {
            productId: string;
            productName: string;
            unitPrice: number;
            quantity: number;
            subtotal: number;
            unitPriceOriginal: number;
            unitPriceFinal: number;
            discountAmount: number;
            discountId: string | null;
            discountLabel: string | null;
            options: OrderItemOptionInput[];
            removedIngredients: RemovedIngredient[];
            notes: string | null;
            packagingUnitPrice: number;
          }[] = [];
          for (const requested of input.items) {
            const product = productMap.get(requested.productId);
            if (!product) throw new OrderProductNotFoundError(requested.productId);
            const selectedIds = requested.optionIds ?? [];
            const comboSelections = resolveComboSelections(
              (product.comboOptionGroups ?? []).map((group) => ({
                id: group.id,
                name: group.name,
                minSelections: group.minSelections,
                maxSelections: group.maxSelections,
                products: group.products.map((choice) => ({
                  id: choice.id,
                  productId: choice.productId,
                  name: choice.product.name,
                  isAvailable: choice.product.isAvailable,
                })),
              })),
              requested.comboChoiceIds ?? [],
            );
            if ((product.comboOptionGroups ?? []).length > 0 && !comboSelections)
              throw new OrderInvalidOptionsError(product.id);
            const removedIngredients = resolveRemovedIngredients(
              removableIngredientsOf(product),
              requested.removedIngredientIds,
            );
            if (!removedIngredients) throw new OrderInvalidRemovedIngredientsError(product.id);
            const selectedCounts = new Map<string, number>();
            for (const optionId of selectedIds)
              selectedCounts.set(optionId, (selectedCounts.get(optionId) ?? 0) + 1);
            const activeGroups = [
              ...product.optionGroups,
              ...(product.globalOptionGroups ?? []).map((link) => ({
                ...link.group,
                productId: product.id,
                options: link.group.options.map((option) => ({
                  ...option,
                  optionGroupId: link.group.id,
                })),
              })),
            ].filter((group) => group.isActive && !('archivedAt' in group && group.archivedAt));
            const availableOptions = activeGroups.flatMap((group) =>
              group.options.filter((option) => option.isAvailable),
            );
            const availableOptionIds = new Set(availableOptions.map((option) => option.id));
            if (selectedIds.some((optionId) => !availableOptionIds.has(optionId)))
              throw new OrderInvalidOptionsError(product.id);
            if (
              activeGroups.some((group) => {
                const groupCount = group.options.reduce(
                  (total, option) => total + (selectedCounts.get(option.id) ?? 0),
                  0,
                );
                if (group.isRequired && groupCount === 0) return true;
                return group.options.some((option) => {
                  const quantity = selectedCounts.get(option.id) ?? 0;
                  return quantity < option.minSelections || quantity > option.maxSelections;
                });
              })
            )
              throw new OrderInvalidOptionsError(product.id);
            const selected = selectedIds
              .map((optionId) => availableOptions.find((option) => option.id === optionId))
              .filter((option): option is (typeof availableOptions)[number] => Boolean(option));
            const unitPriceOriginal =
              product.price.toNumber() +
              selected.reduce((sum, option) => sum + option.price.toNumber(), 0);
            const discount = bestDiscountFor(
              {
                id: product.id,
                price: unitPriceOriginal,
                categoryId: product.categoryId,
                menuId: product.category?.menuId,
              },
              menuDiscounts.map((entry) => ({
                id: entry.id,
                name: entry.name,
                type: entry.type,
                value: Number(entry.value),
                startsAt: entry.startsAt,
                endsAt: entry.endsAt,
                createdAt: entry.createdAt,
                target: {
                  scope: entry.scope,
                  productIds: entry.products.map((item) => item.productId),
                  categoryIds: entry.categories.map((item) => item.categoryId),
                  menuIds: entry.menus.map((item) => item.menuId),
                },
              })),
              new Date(),
            );
            const unitPriceFinal = discount
              ? priceWithDiscount(unitPriceOriginal, discount)
              : unitPriceOriginal;
            const globalOptionIds = globalOptionIdsOf(product);
            const groupNameByOptionId = new Map(
              activeGroups.flatMap((group) =>
                group.options.map((option) => [option.id, group.name] as const),
              ),
            );
            const includedComboProducts = (product.comboIncludes ?? []).map((included) => ({
              name: `${included.quantity > 1 ? `${included.quantity}× ` : ''}${included.product.name}`,
              groupName: 'Productos incluidos',
              price: 0,
            }));
            items.push({
              productId: product.id,
              productName: product.name,
              unitPrice: unitPriceFinal,
              unitPriceOriginal,
              unitPriceFinal,
              discountAmount: Math.max(0, unitPriceOriginal - unitPriceFinal),
              discountId: discount?.id ?? null,
              discountLabel: discount
                ? discount.type === 'PERCENT'
                  ? `-${discount.value}%`
                  : `-$${discount.value.toFixed(2)}`
                : null,
              quantity: requested.quantity,
              subtotal: unitPriceFinal * requested.quantity,
              options: [
                ...includedComboProducts,
                ...selected.map((option) => ({
                  name: option.name,
                  groupName: groupNameByOptionId.get(option.id) ?? null,
                  price: option.price.toNumber(),
                  ...optionSource(globalOptionIds, option.id),
                })),
                ...(comboSelections ?? []),
              ],
              removedIngredients,
              notes: normalizeItemNote(requested.notes) ?? null,
              packagingUnitPrice: chargesPackaging
                ? packagingUnitPrice(
                    product.packagingPrice?.toNumber?.(),
                    product.category?.packagingPrice?.toNumber?.(),
                  )
                : 0,
            });
          }
          if (source === 'PUBLIC')
            await assertStockAvailable(
              tx,
              businessId,
              items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                options: item.options,
                removedIngredientIds: item.removedIngredients.map(
                  (removed) => removed.ingredientId,
                ),
              })),
              inventorySettings ?? undefined,
            );
          const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
          if (source === 'PUBLIC' && !input.acceptPriceChange) {
            const expectedItems = input.items.flatMap((requested) => {
              const expected = requested.expectedUnitPrice ?? requested.expected_unit_price;
              return expected === undefined ? [] : [{ expected, quantity: requested.quantity }];
            });
            const hasItemPriceChange = input.items.some((requested, index) => {
              const expected = requested.expectedUnitPrice ?? requested.expected_unit_price;
              const item = items[index];
              return (
                item !== undefined &&
                expected !== undefined &&
                Math.abs(expected - item.unitPriceFinal) >= 0.01
              );
            });
            if (input.expectedSubtotal !== undefined || expectedItems.length > 0) {
              const expectedItemSubtotal = expectedItems.reduce(
                (sum, item) => sum + item.expected * item.quantity,
                0,
              );
              const expectedSubtotal = input.expectedSubtotal ?? expectedItemSubtotal;
              if (hasItemPriceChange || Math.abs(subtotal - expectedSubtotal) >= 0.01) {
                throw new OrderPriceChangedError(expectedSubtotal, subtotal);
              }
            }
          }
          // Envío a domicilio: se recalcula SIEMPRE aquí, con la configuración vigente.
          // Si difiere del que vio el cliente, el pedido no se crea (DELIVERY_FEE_CHANGED).
          const deliveryQuote =
            input.fulfillmentType === 'DELIVERY'
              ? await quoteOrderDelivery(tx, businessId, source, input)
              : null;
          const last = await tx.order.aggregate({
            where: { businessId },
            _max: { orderNumber: true },
          });
          // ¿El pedido crea un cliente NUEVO? Solo entonces se entrega la llave de su tarjeta:
          // nadie obtiene la tarjeta de otra persona escribiendo su teléfono.
          const savedCustomer = input.customer.phone
            ? await saveOrderCustomer(tx, businessId, {
                name: input.customer.name,
                phone: input.customer.phone,
              })
            : null;
          if (source === 'PUBLIC' && savedCustomer?.isDisabled) throw new CustomerDisabledError();

          // Premio de lealtad (uno por pedido). Se valida y bloquea aquí; si ya no aplica o
          // su descuento cambió, el pedido NO se crea y el cliente confirma el nuevo total.
          const loyaltyReward =
            source === 'PUBLIC' && input.loyalty
              ? await lockRewardForRedemption(tx, {
                  businessId,
                  rewardId: input.loyalty.rewardId,
                  cardToken: input.loyalty.cardToken,
                  expectedDiscount: input.loyalty.expectedDiscount,
                  now,
                })
              : source === 'RESTAURANT' && input.loyaltyRewardId && savedCustomer
                ? await lockRewardForRedemption(tx, {
                    businessId,
                    rewardId: input.loyaltyRewardId,
                    customerId: savedCustomer.id,
                    now,
                  })
                : null;
          let rewardItem: (typeof items)[number] | null = null;
          if (loyaltyReward?.rewardType === 'FREE_PRODUCT') {
            const product = await availableRewardProduct(tx, loyaltyReward);
            if (!product)
              throw new LoyaltyRewardUnavailableError(
                'PRODUCT_UNAVAILABLE',
                input.loyalty?.expectedDiscount,
              );
            // El regalo va a precio completo y se descuenta completo (línea aparte).
            rewardItem = {
              productId: product.id,
              productName: product.name,
              unitPrice: product.price,
              unitPriceOriginal: product.price,
              unitPriceFinal: product.price,
              discountAmount: 0,
              discountId: null,
              discountLabel: null,
              quantity: 1,
              subtotal: product.price,
              options: [REWARD_ITEM_OPTION],
              removedIngredients: [],
              notes: null,
              // El regalo no cobra desechable.
              packagingUnitPrice: 0,
            };
          }
          const orderSubtotal = round2(subtotal + (rewardItem?.subtotal ?? 0));
          const loyaltyDiscountAmount = loyaltyReward
            ? calculateRewardDiscount(
                { type: loyaltyReward.rewardType, value: loyaltyReward.rewardValue },
                { base: orderSubtotal, freeProductPrice: rewardItem?.unitPriceFinal ?? null },
              )
            : 0;
          if (
            input.loyalty &&
            Math.abs(input.loyalty.expectedDiscount - loyaltyDiscountAmount) >= 0.01
          ) {
            throw new LoyaltyRewardChangedError(
              input.loyalty.expectedDiscount,
              loyaltyDiscountAmount,
            );
          }

          let appliedDiscountId: string | null = null;
          let discountAmount = 0;
          const hasProductDiscount = items.some((item) => item.discountAmount > 0);
          // Un solo beneficio por cliente: con premio de lealtad no se aplica el descuento
          // de cliente (este se conserva para el siguiente pedido).
          if (
            source === 'PUBLIC' &&
            savedCustomer &&
            !loyaltyReward &&
            !input.ignoreCustomerDiscount &&
            !hasProductDiscount
          ) {
            const now = new Date();
            await tx.customerDiscount.updateMany({
              where: {
                businessId,
                customerId: savedCustomer.id,
                status: 'AVAILABLE',
                expiresAt: { lte: now },
              },
              data: { status: 'EXPIRED' },
            });
            const candidate = await tx.customerDiscount.findFirst({
              where: {
                businessId,
                customerId: savedCustomer.id,
                status: 'AVAILABLE',
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
              orderBy: { createdAt: 'asc' },
            });
            if (candidate) {
              const calculatedAmount = calculateCustomerDiscountAmount(
                candidate.type,
                candidate.value.toNumber(),
                subtotal,
              );
              if (calculatedAmount > 0) {
                const claimed = await tx.customerDiscount.updateMany({
                  where: {
                    id: candidate.id,
                    status: 'AVAILABLE',
                    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                  },
                  data: { status: 'USED', usedAt: now },
                });
                if (claimed.count === 1) {
                  appliedDiscountId = candidate.id;
                  discountAmount = calculatedAmount;
                } else {
                  throw new CustomerDiscountApplicationFailedError();
                }
              }
            }
          }
          const orderPackagingFee = packagingFee(items, packagingWaived);
          // Productos, opciones e ingredientes quitados se guardan en lote (una inserción por
          // tabla, no una por fila). Los ids se generan aquí, en orden, porque el pedido muestra
          // sus productos y opciones ordenados por id.
          const orderItems = [...items, ...(rewardItem ? [rewardItem] : [])];
          const itemIds = orderedIds(orderItems.length);
          const optionRows = orderItems.flatMap((item, index) =>
            item.options.map((option) => ({ ...option, orderItemId: itemIds[index]! })),
          );
          const optionIds = orderedIds(optionRows.length);
          const removedRows = orderItems.flatMap((item, index) =>
            item.removedIngredients.map((removed) => ({
              ...removed,
              orderItemId: itemIds[index]!,
            })),
          );
          const order = await tx.order.create({
            select: { id: true, createdAt: true },
            data: {
              businessId,
              customerId: savedCustomer?.id,
              orderNumber: (last._max.orderNumber ?? 0) + 1,
              status: initialStatus,
              source,
              fulfillmentType: tableOrder ? 'DINE_IN' : (input.fulfillmentType ?? 'DINE_IN'),
              paymentMethod: (input.paymentMethod ?? 'CASH') as PrismaOrderPaymentMethod,
              subtotal: orderSubtotal,
              discountAmount,
              loyaltyRewardId: loyaltyReward?.id ?? null,
              loyaltyDiscountAmount,
              total: round2(
                Math.max(0, round2(orderSubtotal - discountAmount - loyaltyDiscountAmount)) +
                  orderPackagingFee,
              ),
              packagingFee: orderPackagingFee,
              packagingWaived,
              customerName: input.customer.name,
              customerPhone: input.customer.phone,
              idempotencyKey,
              // Se guarda solo la huella: la llave la tiene únicamente el cliente.
              trackingToken: trackingToken ? hashToken(trackingToken) : null,
              notes: input.notes,
              ...(deliveryQuote && input.delivery
                ? {
                    deliveryAddress: input.delivery.address ?? null,
                    deliveryNeighborhood: input.delivery.neighborhood ?? null,
                    deliveryReference: input.delivery.reference ?? null,
                    deliveryLatitude: input.delivery.latitude,
                    deliveryLongitude: input.delivery.longitude,
                    deliveryDistanceKm: deliveryQuote.distanceKm,
                    deliveryFee: deliveryQuote.fee,
                  }
                : {}),
              ...(tableOrder
                ? {
                    tableId: tableOrder.tableId,
                    tableSessionId: tableOrder.tableSessionId,
                    dinerSessionId: table?.dinerSessionId ?? null,
                    ...(initialStatus === 'PENDING'
                      ? { approvedAt: now, approvedByUserId: actorUserId ?? null }
                      : {}),
                  }
                : {}),
              // Tomado sin internet en el panel: queda con la hora en que se tomó.
              ...(source === 'RESTAURANT' && input.placedAt ? { createdAt: input.placedAt } : {}),
            },
          });
          // Sin escrituras anidadas: Prisma releería el pedido al terminar (un viaje más).
          await tx.orderItem.createMany({
            data: orderItems.map(
              ({ options: _options, removedIngredients: _removed, ...item }, index) => ({
                ...item,
                id: itemIds[index]!,
                orderId: order.id,
              }),
            ),
          });
          await tx.orderStatusHistory.createMany({
            data: [
              {
                orderId: order.id,
                status: initialStatus,
                ...(source === 'RESTAURANT' && input.placedAt
                  ? { createdAt: input.placedAt }
                  : {}),
              },
            ],
          });
          if (optionRows.length > 0)
            await tx.orderItemOption.createMany({
              data: optionRows.map((option, index) => ({ ...option, id: optionIds[index]! })),
            });
          if (removedRows.length > 0)
            await tx.orderItemRemovedIngredient.createMany({ data: removedRows });
          if (appliedDiscountId) {
            await tx.customerDiscount.update({
              where: { id: appliedDiscountId },
              data: { usedOrderId: order.id },
            });
          }
          if (loyaltyReward) {
            await markRewardRedeemedInTx(tx, {
              rewardId: loyaltyReward.id,
              orderId: order.id,
              userId: source === 'RESTAURANT' ? (actorUserId ?? null) : null,
              now,
            });
          }
          // Cliente nuevo con programa activo: recibe su tarjeta y la llave para guardarla.
          let loyaltyCardToken: string | null = null;
          if (source === 'PUBLIC' && savedCustomer?.created) {
            const program = await loadProgramRow(tx, businessId);
            if (program?.enabled) {
              const card = await ensureCardInTx(tx, businessId, savedCustomer.id);
              const row = await tx.loyaltyCard.findUniqueOrThrow({
                where: { id: card.id },
                select: { publicToken: true },
              });
              loyaltyCardToken = row.publicToken;
            }
          }
          return { id: order.id, createdAt: order.createdAt, loyaltyCardToken, trackingToken };
        },
        { timeout: 15_000 },
      );
    } catch (error) {
      // Reintento simultáneo con la misma llave: el otro intento ya guardó el pedido (por eso
      // choca con el índice único o con el límite de pendientes). Se devuelve ese pedido.
      if (
        idempotencyKey &&
        ((error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') ||
          error instanceof DinerPendingLimitError ||
          error instanceof TablePendingLimitError)
      ) {
        const existing = await this.prisma.order.findUnique({
          where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
          include: orderInclude,
        });
        if (existing) return this.replayCreated(existing, businessId, creatorTrackingToken);
      }
      // Falla pasajera de la base de datos (choque, conexión caída): se repite el pedido
      // completo. Solo con llave: si el primer intento sí se guardó, la llave lo devuelve
      // en lugar de crear otro.
      if (idempotencyKey && dbRetry < ORDER_CREATE_DB_RETRIES && isTransientDbError(error)) {
        await new Promise((resolve) => setTimeout(resolve, orderCreateRetryDelayMs(dbRetry)));
        return this.createWithSource(
          businessId,
          input,
          source,
          idempotencyKey,
          actorUserId,
          table,
          creatorTrackingToken,
          undefined,
          dbRetry + 1,
        );
      }
      throw error;
    }

    // The Prisma transaction has committed before any live notification is published.
    // SSE delivery failures must never change the outcome of an already-saved order.
    try {
      orderEventHub.publishNewOrder({
        orderId: created.id,
        restaurantId: businessId,
        createdAt: created.createdAt,
        source,
      });
    } catch {
      // Live notifications are best effort; the order remains persisted.
    }

    const order = await this.prisma.order.findUnique({
      where: { id: created.id },
      include: orderInclude,
    });
    if (!order) throw new Error('Created order could not be loaded');
    return this.withCreatorDetails(
      await toDomain(order),
      businessId,
      {
        loyaltyCardToken: created.loyaltyCardToken,
        trackingToken: created.trackingToken,
      },
      business.paymentCard
        ? {
            clabe: business.paymentCard.clabe,
            beneficiaryName: business.paymentCard.beneficiaryName,
            bankCode: business.paymentCard.bankCode,
            bankName: business.paymentCard.bankName,
            business: { name: business.name },
          }
        : null,
    );
  }

  /**
   * Un reintento con la misma llave encontró el pedido ya guardado. Del restaurante o de una
   * mesa se devuelve tal cual; del menú público, con lo que recibió quien lo envió la primera
   * vez: el token de seguimiento (derivado de la llave), la llave de su tarjeta de lealtad si
   * nació con este pedido y los datos de transferencia.
   */
  private async replayCreated(
    existing: Prisma.OrderGetPayload<{ include: typeof orderInclude }>,
    businessId: string,
    creatorTrackingToken?: string,
  ): Promise<Order> {
    const domain = await toDomain(existing);
    if (!creatorTrackingToken) return domain;
    let loyaltyCardToken: string | null = null;
    if (existing.customerId) {
      const card = await this.prisma.loyaltyCard.findUnique({
        where: { businessId_customerId: { businessId, customerId: existing.customerId } },
        select: { publicToken: true, createdAt: true },
      });
      // Solo si la tarjeta se creó junto con el pedido (cliente nuevo), como en la 1ª respuesta.
      const bornWithOrder =
        card && Math.abs(card.createdAt.getTime() - existing.createdAt.getTime()) <= 60_000;
      if (card && bornWithOrder) loyaltyCardToken = card.publicToken;
    }
    return this.withCreatorDetails(domain, businessId, {
      loyaltyCardToken,
      trackingToken: creatorTrackingToken,
    });
  }

  /** Llaves que solo recibe quien envió el pedido, en esta respuesta y nunca después. */
  private async withCreatorDetails(
    domain: Order,
    businessId: string,
    created: { loyaltyCardToken: string | null; trackingToken: string | null },
    /** Tarjeta activa ya leída al crear el pedido (evita leerla otra vez). */
    loadedCard?: {
      clabe: string;
      beneficiaryName: string;
      bankCode: string;
      bankName: string;
      business: { name: string };
    } | null,
  ): Promise<Order> {
    const mapped =
      created.loyaltyCardToken || created.trackingToken
        ? Order.create({
            ...domain.toJSON(),
            ...(created.loyaltyCardToken ? { loyaltyCardToken: created.loyaltyCardToken } : {}),
            ...(created.trackingToken ? { trackingToken: created.trackingToken } : {}),
          })
        : domain;
    if (mapped.toJSON().paymentMethod === 'TRANSFER') {
      const card = loadedCard !== undefined ? loadedCard : await this.prisma.restaurantPaymentCard.findUnique({
        where: { businessId },
        select: {
          clabe: true,
          beneficiaryName: true,
          bankCode: true,
          bankName: true,
          business: { select: { name: true } },
        },
      });
      if (card) {
        const props = mapped.toJSON();
        return Order.create({
          ...props,
          transferCard: { ...card, restaurantName: card.business.name },
        });
      }
    }
    return mapped;
  }

  async handOver(ownerUserId: string, orderId: string, handedOverAt?: Date): Promise<Order | null> {
    const scope = { id: orderId, business: { users: { some: { id: ownerUserId } } } };
    const existing = await this.prisma.order.findFirst({
      where: scope,
      select: { businessId: true, status: true, fulfillmentType: true, handedOverAt: true },
    });
    if (!existing) return null;
    if (!existing.handedOverAt) {
      // A domicilio sale del tablero con el flujo del repartidor (En camino / Entregado).
      if (existing.status !== 'READY' || existing.fulfillmentType === 'DELIVERY')
        throw new OrderNotHandOverableError(existing.status);
      const now = handedOverAt ?? new Date();
      const changed = await this.prisma.order.updateMany({
        where: { ...scope, status: 'READY', handedOverAt: null },
        data: { handedOverAt: now, handedOverByUserId: ownerUserId },
      });
      if (changed.count === 1) {
        // Las otras pantallas (otra tablet de cocina, la caja) vuelven a leer el pedido.
        orderEventHub.publishDeliveryUpdated({
          orderId,
          businessId: existing.businessId,
          deliveryStatus: 'HANDED_OVER',
          updatedAt: now,
        });
      } else {
        // Otra pantalla lo entregó (idempotente) o lo cambió de estado (p. ej. cancelado).
        const current = await this.prisma.order.findFirst({
          where: scope,
          select: { status: true, handedOverAt: true },
        });
        if (!current) return null;
        if (!current.handedOverAt) throw new OrderNotHandOverableError(current.status);
      }
    }
    return this.getById(ownerUserId, orderId);
  }

  async getById(ownerUserId: string, orderId: string): Promise<Order | null> {
    const row = await this.prisma.order.findFirst({
      where: { id: orderId, business: { users: { some: { id: ownerUserId } } } },
      include: orderInclude,
    });
    return row ? await toDomain(row) : null;
  }

  /** Filtros de la lista (negocio, periodo, estado y búsqueda), con el acceso ya validado. */
  private async listWhere(ownerUserId: string, input: Omit<ListOrdersDTO, 'page' | 'limit'>) {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
      select: {
        businessId: true,
        business: { select: { settings: { select: { timezone: true } } } },
      },
    });
    if (!user?.businessId) throw new OrderBusinessNotFoundError();
    if (user.businessId !== input.businessId) throw new OrderBusinessAccessError();
    const timezone = user.business?.settings?.timezone || 'America/Mazatlan';
    const periodRange = input.period
      ? getBusinessPeriodRange(input.period, timezone, new Date())
      : undefined;
    const search = input.search?.trim();
    const normalizedSearchPhone = search ? normalizePhone(search) : '';
    const numericSearch = search && /^\d+$/.test(search);
    const searchPhone = numericSearch
      ? normalizedSearchPhone
      : /^\d{10}$/.test(normalizedSearchPhone)
        ? normalizedSearchPhone
        : '';
    const searchPhoneSuffix = Boolean(numericSearch && normalizedSearchPhone.length < 10);
    // Prisma Int values are 32-bit. Do not add an out-of-range numeric search
    // as an orderNumber predicate (for example, a 10-digit customer phone).
    const parsedOrderNumber = numericSearch ? Number(search) : undefined;
    const searchOrderNumber =
      parsedOrderNumber !== undefined &&
      Number.isInteger(parsedOrderNumber) &&
      parsedOrderNumber >= -2147483648 &&
      parsedOrderNumber <= 2147483647
        ? parsedOrderNumber
        : undefined;
    const searchByNumber =
      searchOrderNumber !== undefined && Number.isSafeInteger(searchOrderNumber)
        ? { orderNumber: searchOrderNumber }
        : undefined;
    const numericOrderIds =
      search && /^\d+$/.test(search) && typeof this.prisma.$queryRaw === 'function'
        ? (
            await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
              SELECT "id"
              FROM "Order"
              WHERE "businessId" = ${input.businessId}
                AND CAST("orderNumber" AS TEXT) LIKE ${`%${search}`}
            `)
          ).map((row) => row.id)
        : [];
    const where = {
      businessId: input.businessId,
      business: { users: { some: { id: ownerUserId } } },
      ...(periodRange ? { createdAt: { gte: periodRange.start, lt: periodRange.end } } : {}),
      ...(input.requests
        ? requestsFilter[input.requests]
        : input.kitchen
          ? { AND: [{ OR: kitchenActiveFilter }] }
          : input.status
            ? { status: input.status }
            : {}),
      ...(input.tableSessionId ? { tableSessionId: input.tableSessionId } : {}),
      ...(search
        ? {
            OR: [
              { id: search },
              ...(searchByNumber ? [searchByNumber] : []),
              ...(numericOrderIds.length > 0 ? [{ id: { in: numericOrderIds } }] : []),
              { customerName: { contains: search, mode: 'insensitive' as const } },
              ...(searchPhone
                ? [
                    {
                      customerPhone: searchPhoneSuffix
                        ? { endsWith: searchPhone }
                        : { contains: searchPhone },
                    },
                  ]
                : []),
            ],
          }
        : {}),
    } satisfies Prisma.OrderWhereInput;
    return where;
  }

  async statusCounts(ownerUserId: string, input: OrderStatusCountsDTO) {
    const where = await this.listWhere(ownerUserId, input);
    // Dos consultas agrupadas en lugar de una (o dos) por estado: pedidos por estado y, con mesas
    // agrupadas, las cuentas de mesa de cada estado.
    const [byStatus, tableGroups] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], where, _count: { _all: true } }),
      input.groupTables
        ? this.prisma.order.groupBy({
            by: ['status', 'tableSessionId'],
            where: { ...where, tableSessionId: { not: null } },
            _count: { _all: true },
          })
        : [],
    ]);
    const orders = new Map(byStatus.map((group) => [group.status, group._count._all]));
    const totalOrders = byStatus.reduce((sum, group) => sum + group._count._all, 0);
    // Con mesas agrupadas cuentan tarjetas: una por cuenta de mesa y una por pedido suelto.
    const cards = (status: OrderStatus | undefined) => {
      const groups = tableGroups.filter((group) => status === undefined || group.status === status);
      const sessions = new Set(groups.map((group) => group.tableSessionId)).size;
      const tableOrders = groups.reduce((sum, group) => sum + group._count._all, 0);
      const ordersInStatus = status === undefined ? totalOrders : (orders.get(status) ?? 0);
      return sessions + ordersInStatus - tableOrders;
    };
    const entries = [...ORDER_STATUS_VALUES, undefined].map((status) => {
      const count =
        input.groupTables && isGroupableStatus(status)
          ? cards(status)
          : status === undefined
            ? totalOrders
            : (orders.get(status) ?? 0);
      return [status ?? 'ALL', count] as const;
    });
    return Object.fromEntries(entries) as Record<OrderStatus | 'ALL', number>;
  }

  async list(
    ownerUserId: string,
    input: ListOrdersDTO,
  ): Promise<{ orders: Order[]; total: number; entries?: OrderListEntry[] }> {
    const where = await this.listWhere(ownerUserId, input);
    if (
      !input.kitchen &&
      !input.requests &&
      input.groupTables &&
      !input.tableSessionId &&
      isGroupableStatus(input.status)
    )
      return this.listGroupedByTable(input, where);
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        // Cocina trabaja en orden de llegada: si hay más pedidos que el límite, primero los
        // más antiguos (nunca se pierden de vista los que llevan más tiempo esperando).
        orderBy: input.requests
          ? requestsOrder[input.requests]
          : { createdAt: input.kitchen ? 'asc' : 'desc' },
        skip: (input.page - 1) * input.limit,
        take: input.limit,
        include: orderInclude,
      }),
      this.prisma.order.count({ where }),
    ]);
    return { orders: await Promise.all(rows.map(toDomain)), total };
  }

  /**
   * Comanda con cuentas de mesa: una tarjeta por cuenta (todas sus rondas juntas) y una por
   * cada pedido suelto, ordenadas por el pedido más reciente que coincide con los filtros.
   * Paginación y `total` cuentan tarjetas. La cuenta aparece si al menos una ronda coincide
   * con el filtro, pero trae TODAS sus rondas para que cocina vea la mesa completa.
   */
  private async listGroupedByTable(
    input: ListOrdersDTO,
    where: Prisma.OrderWhereInput,
  ): Promise<{ orders: Order[]; total: number; entries: OrderListEntry[] }> {
    const loose = { ...where, tableSessionId: null } satisfies Prisma.OrderWhereInput;
    const [sessionGroups, looseOrders, looseTotal] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['tableSessionId'],
        where: { ...where, tableSessionId: { not: null } },
        _max: { createdAt: true },
      }),
      // Con las primeras `page × limit` de cada lado alcanza para armar la página mezclada.
      this.prisma.order.findMany({
        where: loose,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: input.page * input.limit,
        select: { id: true, createdAt: true },
      }),
      this.prisma.order.count({ where: loose }),
    ]);

    type Ref = { kind: 'order' | 'table'; id: string; at: number };
    const refs: Ref[] = [
      ...sessionGroups.flatMap((group) =>
        group.tableSessionId
          ? [
              {
                kind: 'table' as const,
                id: group.tableSessionId,
                at: group._max.createdAt?.getTime() ?? 0,
              },
            ]
          : [],
      ),
      ...looseOrders.map((order) => ({
        kind: 'order' as const,
        id: order.id,
        at: order.createdAt.getTime(),
      })),
    ].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    const total = sessionGroups.length + looseTotal;
    const pageRefs = refs.slice((input.page - 1) * input.limit, input.page * input.limit);

    const looseIds = pageRefs.filter((ref) => ref.kind === 'order').map((ref) => ref.id);
    const sessionIds = pageRefs.filter((ref) => ref.kind === 'table').map((ref) => ref.id);
    const scope = { businessId: input.businessId };
    const [looseRows, sessionRows, sessions] = await Promise.all([
      looseIds.length
        ? this.prisma.order.findMany({
            where: { ...scope, id: { in: looseIds } },
            include: orderInclude,
          })
        : [],
      sessionIds.length
        ? this.prisma.order.findMany({
            where: { ...scope, tableSessionId: { in: sessionIds } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            include: orderInclude,
          })
        : [],
      sessionIds.length
        ? this.prisma.tableSession.findMany({
            where: { ...scope, id: { in: sessionIds } },
            select: {
              id: true,
              status: true,
              openedAt: true,
              tableId: true,
              table: { select: { number: true } },
            },
          })
        : [],
    ]);

    const byId = new Map<string, Order>();
    const orderIdsBySession = new Map<string, string[]>();
    for (const row of [...looseRows, ...sessionRows]) {
      byId.set(row.id, await toDomain(row));
      if (row.tableSessionId)
        orderIdsBySession.set(row.tableSessionId, [
          ...(orderIdsBySession.get(row.tableSessionId) ?? []),
          row.id,
        ]);
    }
    const sessionById = new Map(sessions.map((session) => [session.id, session]));

    const entries: OrderListEntry[] = [];
    const orders: Order[] = [];
    for (const ref of pageRefs) {
      if (ref.kind === 'order') {
        const order = byId.get(ref.id);
        if (!order) continue;
        entries.push({ type: 'order', orderId: ref.id });
        orders.push(order);
        continue;
      }
      const session = sessionById.get(ref.id);
      const orderIds = orderIdsBySession.get(ref.id) ?? [];
      if (!session || !orderIds.length) continue;
      entries.push({
        type: 'table',
        session: {
          id: session.id,
          tableId: session.tableId,
          tableNumber: session.table.number,
          open: session.status === 'OPEN',
          openedAt: session.openedAt,
        },
        orderIds,
      });
      for (const id of orderIds) orders.push(byId.get(id)!);
    }
    return { orders, total, entries };
  }

  async update(ownerUserId: string, orderId: string, input: UpdateOrderDTO): Promise<Order> {
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.order.findFirst({
          where: { id: orderId, business: { users: { some: { id: ownerUserId } } } },
          include: orderInclude,
        });
        if (!existing) throw new OrderNotFoundError();
        if (existing.status !== 'PENDING' && existing.status !== 'PREPARING')
          throw new OrderNotEditableError(existing.status);
        if (
          existing.fulfillmentType === 'DELIVERY' &&
          input.fulfillmentType !== undefined &&
          input.fulfillmentType !== existing.fulfillmentType
        )
          throw new OrderDeliveryFulfillmentLockedError();
        // Un pedido de mesa se sirve en la mesa: no se cambia a "para llevar".
        if (
          existing.tableId &&
          input.fulfillmentType !== undefined &&
          input.fulfillmentType !== 'DINE_IN'
        )
          throw new OrderTableFulfillmentLockedError();

        const productIds = input.items.map((item) => item.productId);
        const packagingSettings = tx.businessSettings?.findUnique
          ? await tx.businessSettings.findUnique({
              where: { businessId: existing.businessId },
              select: { packagingEnabled: true },
            })
          : null;
        const nextFulfillment = input.fulfillmentType ?? existing.fulfillmentType;
        const chargesPackaging = packagingApplies({
          enabled: packagingSettings?.packagingEnabled ?? false,
          fulfillmentType: nextFulfillment,
          isTableOrder: Boolean(existing.tableId),
        });
        const packagingWaived =
          chargesPackaging && (input.packagingWaived ?? existing.packagingWaived ?? false);
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, businessId: existing.businessId, isAvailable: true },
          include: {
            category: { select: { menuId: true, packagingPrice: true } },
            optionGroups: { include: { options: true } },
            globalOptionGroups: { include: { group: { include: { options: true } } } },
            comboOptionGroups: { include: { products: { include: { product: true } } } },
            comboIncludes: { include: { product: true } },
            recipeItems: { select: { ingredientId: true, ingredient: { select: { name: true } } } },
            recipeTemplates: {
              select: {
                template: {
                  select: {
                    recipeItems: {
                      select: { ingredientId: true, ingredient: { select: { name: true } } },
                    },
                  },
                },
              },
            },
          },
        });
        const discounts = tx.discount?.findMany
          ? await tx.discount.findMany({
              where: {
                businessId: existing.businessId,
                status: 'ACTIVE',
                startsAt: { lte: new Date() },
                endsAt: { gt: new Date() },
              },
              include: { products: true, categories: true, menus: true },
            })
          : [];
        if (input.paymentMethod === 'TRANSFER') {
          const paymentCard = await tx.restaurantPaymentCard.findFirst({
            where: { businessId: existing.businessId, isActive: true },
            select: { id: true },
          });
          if (!paymentCard) throw new OrderTransferUnavailableError();
        }
        const assignedCustomer =
          input.customerId !== undefined
            ? input.customerId
              ? await tx.customer.findFirst({
                  where: { id: input.customerId, businessId: existing.businessId },
                  select: { id: true, name: true, phone: true },
                })
              : null
            : undefined;
        if (input.customerId && !assignedCustomer) throw new OrderCustomerNotFoundError();
        const productMap = new Map(products.map((product) => [product.id, product]));
        const oldItems = new Map(existing.items.map((item) => [item.id, item]));
        const builtItems: Array<{
          id?: string;
          productId: string;
          productName: string;
          unitPrice: number;
          unitPriceOriginal: number;
          unitPriceFinal: number;
          discountAmount: number;
          discountId: string | null;
          discountLabel: string | null;
          quantity: number;
          subtotal: number;
          options: OrderItemOptionInput[];
          /** undefined: renglón existente que conserva los ingredientes que ya se quitaron. */
          removedIngredients: RemovedIngredient[] | undefined;
          /** undefined: renglón existente que conserva su comentario. */
          notes: string | null | undefined;
          packagingUnitPrice: number;
        }> = [];

        for (const requested of input.items) {
          const product = productMap.get(requested.productId);
          if (!product) throw new OrderProductNotFoundError(requested.productId);
          const previous = requested.id ? oldItems.get(requested.id) : undefined;
          if (requested.id && !previous) throw new OrderProductNotFoundError(requested.productId);
          if (previous && previous.productId !== product.id)
            throw new OrderProductNotFoundError(requested.productId);

          const preservePreviousOptions = Boolean(previous && requested.optionIds === undefined);
          const selectedIds = requested.optionIds ?? [];
          const comboSelections = resolveComboSelections(
            (product.comboOptionGroups ?? []).map((group) => ({
              id: group.id,
              name: group.name,
              minSelections: group.minSelections,
              maxSelections: group.maxSelections,
              products: group.products.map((choice) => ({
                id: choice.id,
                productId: choice.productId,
                name: choice.product.name,
                isAvailable: choice.product.isAvailable,
              })),
            })),
            requested.comboChoiceIds ?? [],
          );
          if (
            !preservePreviousOptions &&
            (product.comboOptionGroups ?? []).length > 0 &&
            !comboSelections
          )
            throw new OrderInvalidOptionsError(product.id);
          const preservePreviousRemovals = Boolean(
            previous && requested.removedIngredientIds === undefined,
          );
          const removedIngredients = preservePreviousRemovals
            ? undefined
            : resolveRemovedIngredients(
                removableIngredientsOf(product),
                requested.removedIngredientIds,
              );
          if (removedIngredients === null)
            throw new OrderInvalidRemovedIngredientsError(product.id);
          const selectedCounts = new Map<string, number>();
          for (const optionId of selectedIds)
            selectedCounts.set(optionId, (selectedCounts.get(optionId) ?? 0) + 1);
          const activeGroups = [
            ...product.optionGroups,
            ...(product.globalOptionGroups ?? []).map((link) => ({
              ...link.group,
              productId: product.id,
              options: link.group.options.map((option) => ({
                ...option,
                optionGroupId: link.group.id,
              })),
            })),
          ].filter((group) => group.isActive && !('archivedAt' in group && group.archivedAt));
          const availableOptions = activeGroups.flatMap((group) =>
            group.options.filter((option) => option.isAvailable),
          );
          const availableOptionIds = new Set(availableOptions.map((option) => option.id));
          if (
            !preservePreviousOptions &&
            selectedIds.some((optionId) => !availableOptionIds.has(optionId))
          )
            throw new OrderInvalidOptionsError(product.id);
          if (
            !preservePreviousOptions &&
            activeGroups.some((group) => {
              const groupCount = group.options.reduce(
                (total, option) => total + (selectedCounts.get(option.id) ?? 0),
                0,
              );
              if (group.isRequired && groupCount === 0) return true;
              return group.options.some((option) => {
                const quantity = selectedCounts.get(option.id) ?? 0;
                return quantity < option.minSelections || quantity > option.maxSelections;
              });
            })
          )
            throw new OrderInvalidOptionsError(product.id);

          const selected = selectedIds
            .map((optionId) => availableOptions.find((option) => option.id === optionId))
            .filter((option): option is (typeof availableOptions)[number] => Boolean(option));
          const previousOptionTotal = previous
            ? previous.options.reduce((sum, option) => sum + option.price.toNumber(), 0)
            : 0;
          const optionTotal = preservePreviousOptions
            ? previousOptionTotal
            : selected.reduce((sum, option) => sum + option.price.toNumber(), 0);
          const productBasePrice = previous
            ? Math.max(0, previous.unitPriceOriginal.toNumber() - previousOptionTotal)
            : product.price.toNumber();
          const unitPriceOriginal = productBasePrice + optionTotal;
          const discount = bestDiscountFor(
            {
              id: product.id,
              price: unitPriceOriginal,
              categoryId: product.categoryId,
              menuId: product.category?.menuId,
            },
            discounts.map((entry) => ({
              id: entry.id,
              name: entry.name,
              type: entry.type,
              value: Number(entry.value),
              startsAt: entry.startsAt,
              endsAt: entry.endsAt,
              createdAt: entry.createdAt,
              target: {
                scope: entry.scope,
                productIds: entry.products.map((item) => item.productId),
                categoryIds: entry.categories.map((item) => item.categoryId),
                menuIds: entry.menus.map((item) => item.menuId),
              },
            })),
            new Date(),
          );
          const unitPriceFinal = discount
            ? priceWithDiscount(unitPriceOriginal, discount)
            : unitPriceOriginal;
          const globalOptionIds = globalOptionIdsOf(product);
          const groupNameByOptionId = new Map(
            activeGroups.flatMap((group) =>
              group.options.map((option) => [option.id, group.name] as const),
            ),
          );
          const includedComboProducts = (product.comboIncludes ?? []).map((included) => ({
            name: `${included.quantity > 1 ? `${included.quantity}× ` : ''}${included.product.name}`,
            groupName: 'Productos incluidos',
            price: 0,
          }));
          builtItems.push({
            id: previous?.id,
            productId: product.id,
            productName: product.name,
            unitPrice: unitPriceFinal,
            unitPriceOriginal,
            unitPriceFinal,
            discountAmount: Math.max(0, unitPriceOriginal - unitPriceFinal),
            discountId: discount?.id ?? null,
            discountLabel: discount
              ? discount.type === 'PERCENT'
                ? `-${discount.value}%`
                : `-$${discount.value.toFixed(2)}`
              : null,
            quantity: requested.quantity,
            subtotal: unitPriceFinal * requested.quantity,
            options: preservePreviousOptions
              ? previous!.options.map((option) => ({
                  name: option.name,
                  groupName: option.groupName,
                  price: option.price.toNumber(),
                  productOptionId: option.productOptionId,
                  globalOptionId: option.globalOptionId,
                }))
              : [
                  ...includedComboProducts,
                  ...selected.map((option) => ({
                    name: option.name,
                    groupName: groupNameByOptionId.get(option.id) ?? null,
                    price: option.price.toNumber(),
                    ...optionSource(globalOptionIds, option.id),
                  })),
                  ...(comboSelections ?? []),
                ],
            removedIngredients,
            notes: normalizeItemNote(requested.notes),
            packagingUnitPrice: chargesPackaging
              ? packagingUnitPrice(
                  product.packagingPrice?.toNumber?.(),
                  product.category?.packagingPrice?.toNumber?.(),
                )
              : 0,
          });
        }

        const subtotal = builtItems.reduce((sum, item) => sum + item.subtotal, 0);
        // Product discounts are already reflected in each item's final unit price.
        // The order-level discount is the persisted customer discount snapshot.
        const discountAmount = existing.discountAmount.toNumber();
        // Premio de lealtad canjeado en este pedido: se recalcula con los productos nuevos
        // (porcentaje sobre el nuevo subtotal, monto fijo sin pasar del subtotal, producto
        // regalado = su renglón si sigue en el pedido).
        const activeReward =
          existing.loyaltyReward &&
          existing.loyaltyReward.status === 'REDEEMED' &&
          existing.loyaltyReward.redeemedOrderId === existing.id
            ? existing.loyaltyReward
            : null;
        const loyaltyDiscountAmount = activeReward
          ? calculateRewardDiscount(
              { type: activeReward.rewardType, value: activeReward.rewardValue.toNumber() },
              {
                base: subtotal - discountAmount,
                freeProductPrice:
                  activeReward.rewardType === 'FREE_PRODUCT'
                    ? (builtItems.find((item) => item.productId === activeReward.rewardProductId)
                        ?.unitPriceFinal ?? 0)
                    : null,
              },
            )
          : 0;
        const orderPackagingFee = packagingFee(builtItems, packagingWaived);
        const total = round2(
          Math.max(0, round2(subtotal - discountAmount - loyaltyDiscountAmount)) +
            orderPackagingFee,
        );
        const before = {
          customerName: existing.customerName,
          customerPhone: existing.customerPhone,
          fulfillmentType: existing.fulfillmentType,
          paymentMethod: existing.paymentMethod,
          notes: existing.notes,
          items: existing.items.map((item) => ({
            id: item.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice.toNumber(),
            subtotal: item.subtotal.toNumber(),
            options: item.options.map((option) => ({
              name: option.name,
              groupName: option.groupName,
              price: option.price.toNumber(),
            })),
            removedIngredients: item.removedIngredients.map((removed) => ({
              ingredientId: removed.ingredientId,
              name: removed.name,
            })),
          })),
          subtotal: existing.subtotal.toNumber(),
          discountAmount: existing.discountAmount.toNumber(),
          loyaltyDiscountAmount: existing.loyaltyDiscountAmount.toNumber(),
          packagingFee: existing.packagingFee?.toNumber?.() ?? 0,
          total: existing.total.toNumber(),
        };
        const after = {
          customerName:
            assignedCustomer !== undefined
              ? (assignedCustomer?.name ?? null)
              : existing.customerName,
          customerPhone:
            assignedCustomer !== undefined
              ? (assignedCustomer?.phone ?? null)
              : existing.customerPhone,
          fulfillmentType: input.fulfillmentType ?? existing.fulfillmentType,
          paymentMethod: input.paymentMethod ?? existing.paymentMethod,
          notes: existing.notes,
          items: builtItems.map((item) => ({
            ...item,
            removedIngredients:
              item.removedIngredients ??
              (item.id ? oldItems.get(item.id)?.removedIngredients : undefined)?.map((removed) => ({
                ingredientId: removed.ingredientId,
                name: removed.name,
              })) ??
              [],
          })),
          subtotal,
          discountAmount,
          loyaltyDiscountAmount,
          packagingFee: orderPackagingFee,
          total,
        };
        const changed = await tx.order.updateMany({
          where: {
            id: orderId,
            version: input.expectedVersion,
            status: { in: ['PENDING', 'PREPARING'] },
            business: { users: { some: { id: ownerUserId } } },
          },
          data: {
            customerId:
              assignedCustomer !== undefined ? (assignedCustomer?.id ?? null) : existing.customerId,
            customerName: after.customerName,
            customerPhone: after.customerPhone,
            fulfillmentType: after.fulfillmentType,
            paymentMethod: after.paymentMethod,
            notes: after.notes,
            subtotal,
            discountAmount,
            loyaltyDiscountAmount,
            packagingFee: orderPackagingFee,
            packagingWaived,
            total,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          const current = await tx.order.findUnique({
            where: { id: orderId },
            select: { version: true, status: true },
          });
          if (!current) throw new OrderNotFoundError();
          if (current.status !== 'PENDING' && current.status !== 'PREPARING')
            throw new OrderNotEditableError(current.status);
          throw new OrderVersionConflictError(input.expectedVersion, current.version);
        }
        const retainedIds = builtItems.flatMap((item) => (item.id ? [item.id] : []));
        await tx.orderItem.deleteMany({
          where: { orderId, ...(retainedIds.length ? { id: { notIn: retainedIds } } : {}) },
        });
        // Opciones e ingredientes quitados de los renglones que se conservan: se reemplazan en
        // una sola pasada para todo el pedido (antes eran 2 a 4 consultas por renglón).
        const retained = builtItems.flatMap((item) => (item.id ? [{ ...item, id: item.id }] : []));
        if (retained.length) {
          await tx.orderItemOption.deleteMany({ where: { orderItemId: { in: retainedIds } } });
          const options = retained.flatMap((item) =>
            item.options.map((option) => ({ orderItemId: item.id, ...option })),
          );
          if (options.length) await tx.orderItemOption.createMany({ data: options });
          // Un renglón editado sin `removedIngredients` conserva los que ya tenía.
          const withRemoved = retained.filter((item) => item.removedIngredients);
          if (withRemoved.length) {
            await tx.orderItemRemovedIngredient.deleteMany({
              where: { orderItemId: { in: withRemoved.map((item) => item.id) } },
            });
            const removed = withRemoved.flatMap((item) =>
              (item.removedIngredients ?? []).map((entry) => ({ orderItemId: item.id, ...entry })),
            );
            if (removed.length) await tx.orderItemRemovedIngredient.createMany({ data: removed });
          }
        }
        for (const item of builtItems) {
          const data = {
            productId: item.productId,
            productName: item.productName,
            unitPrice: item.unitPrice,
            unitPriceOriginal: item.unitPriceOriginal,
            unitPriceFinal: item.unitPriceFinal,
            discountAmount: item.discountAmount,
            discountId: item.discountId,
            discountLabel: item.discountLabel,
            quantity: item.quantity,
            subtotal: item.subtotal,
            packagingUnitPrice: item.packagingUnitPrice,
          };
          if (item.id) {
            await tx.orderItem.update({
              where: { id: item.id },
              data: { ...data, ...(item.notes !== undefined ? { notes: item.notes } : {}) },
            });
          } else {
            await tx.orderItem.create({
              data: {
                orderId,
                ...data,
                notes: item.notes ?? null,
                options: { create: item.options },
                removedIngredients: { create: item.removedIngredients ?? [] },
              },
            });
          }
        }
        await tx.orderModification.create({
          data: {
            orderId,
            userId: ownerUserId,
            version: input.expectedVersion + 1,
            changes: { before, after },
          },
        });
      },
      { timeout: 20_000 },
    );
    const updated = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: orderInclude,
    });
    if (!updated) throw new OrderNotFoundError();
    return toDomain(updated);
  }

  async updateStatus(
    ownerUserId: string,
    orderId: string,
    status: OrderStatus,
    timings: OrderStatusTimings = {},
    options: OrderStatusChangeOptions = {},
  ) {
    const transactionStartedAt = performance.now();
    let stockNotices: StockAlertNotice[] = [];
    let cancelledDeliveryOrderId: string | null = null;
    // `null as …`: se asigna dentro de la transacción y TS no debe estrecharlo a null.
    let cancelledTableOrder = null as { businessId: string; tableId: string | null } | null;
    // Entrando → Preparando, el movimiento más frecuente de cocina: una sola sentencia
    // atómica. Si no aplica (otro negocio, ya se movió, se canceló…), sigue la ruta completa,
    // que da el error exacto.
    // Un cambio hecho sin internet lleva su propia hora: va por la ruta completa.
    const fastUpdate =
      status === 'PREPARING' && !options.changedAt
        ? await this.startPreparing(ownerUserId, orderId, timings)
        : null;
    const update =
      fastUpdate ??
      (await this.prisma.$transaction(async (tx) => {
        const lookupStartedAt = performance.now();
        const existing = await tx.order.findFirst({
          where: { id: orderId, business: { users: { some: { id: ownerUserId } } } },
          select: {
            id: true,
            businessId: true,
            orderNumber: true,
            status: true,
            fulfillmentType: true,
            customerId: true,
            total: true,
            tableId: true,
            tableSessionId: true,
            handedOverAt: true,
            delivery: { select: { id: true, status: true } },
            _count: { select: { statusHistory: true } },
            statusHistory: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { createdAt: true },
            },
          },
        });
        timings.lookupMs = performance.now() - lookupStartedAt;
        if (!existing) return null;
        // Cancelar un pedido de una cuenta de mesa: la cuenta debe seguir abierta. Se bloquea su
        // fila para que "Cerrar cuenta" no cobre al mismo tiempo un total que está cambiando.
        const cancellingTableOrder = status === 'CANCELLED' && existing.tableSessionId !== null;
        if (cancellingTableOrder) {
          const open = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "table_sessions"
          WHERE "id" = ${existing.tableSessionId} AND "status" = 'OPEN'
          FOR UPDATE`;
          if (!open.length) throw new OrderTableSessionClosedError();
        }
        if (
          !isStatusChangeAllowed(existing.status, status, {
            isDeliveryOrder: existing.fulfillmentType === 'DELIVERY',
            deliveryStatus: existing.delivery?.status ?? null,
            inOpenTableSession: cancellingTableOrder,
            handedOver: existing.handedOverAt !== null,
          })
        )
          throw new OrderInvalidStatusTransitionError(existing.status, status);

        const databaseStatus = status as PrismaOrderStatus;
        const previousStatusAt = existing.statusHistory[0]?.createdAt.getTime() ?? 0;
        // Sin internet: la hora en que se hizo el cambio, pero siempre después del anterior.
        const updatedAt = new Date(
          Math.max(options.changedAt?.getTime() ?? Date.now(), previousStatusAt + 1),
        );
        const updateStartedAt = performance.now();
        const changed = await tx.order.updateMany({
          where: {
            id: orderId,
            status: existing.status,
            // Si otra persona lo movió a otra cuenta justo antes, no se cancela a ciegas.
            tableSessionId: existing.tableSessionId,
            // Regresar de Listo: solo si nadie lo entregó al cliente mientras tanto.
            ...(existing.status === 'READY' ? { handedOverAt: null } : {}),
            business: { users: { some: { id: ownerUserId } } },
          },
          data:
            status === 'CANCELLED'
              ? {
                  status: databaseStatus,
                  updatedAt,
                  cancelledAt: updatedAt,
                  cancelledByUserId: ownerUserId,
                  cancelledReason: options.cancelReason ?? null,
                }
              : { status: databaseStatus, updatedAt },
        });
        timings.updateMs = performance.now() - updateStartedAt;
        if (changed.count !== 1) {
          const current = await tx.order.findFirst({
            where: { id: orderId, business: { users: { some: { id: ownerUserId } } } },
            select: { status: true },
          });
          if (!current) return null;
          throw new OrderInvalidStatusTransitionError(current.status, status);
        }

        // Cancelar el pedido cancela su entrega pendiente o tomada (en la misma transacción).
        // Si justo la entregaron al repartidor, el cambio condicionado falla y se revierte todo.
        if (
          status === 'CANCELLED' &&
          existing.delivery &&
          (existing.delivery.status === 'PENDING' || existing.delivery.status === 'ACCEPTED')
        ) {
          const cancelled = await tx.delivery.updateMany({
            where: { id: existing.delivery.id, status: { in: ['PENDING', 'ACCEPTED'] } },
            data: { status: 'CANCELLED', cancelledAt: updatedAt },
          });
          if (cancelled.count !== 1) {
            throw new OrderInvalidStatusTransitionError(existing.status, status);
          }
          cancelledDeliveryOrderId = existing.id;
        }
        if (cancellingTableOrder)
          cancelledTableOrder = { businessId: existing.businessId, tableId: existing.tableId };

        const historyStartedAt = performance.now();
        await tx.orderStatusHistory.create({
          data: { orderId, status: databaseStatus, createdAt: updatedAt },
        });
        timings.historyMs = performance.now() - historyStartedAt;
        // Ingredients are deducted when the order is READY, in the same transaction
        // as the status change so both succeed or fail together.
        if (status === 'READY') stockNotices = await consumeStockForOrder(tx, orderId);
        // Cocina lo regresó de Listo a Preparando: vuelve lo que se descontó y se anula el sello
        // que se dio al terminarlo. Al volver a Listo se descuenta y se sella otra vez.
        const leavingReady = existing.status === 'READY' && status === 'PREPARING';
        if (leavingReady) {
          stockNotices = await returnStockForOrder(tx, orderId);
          await onOrderBackToKitchenInTx(tx, {
            businessId: existing.businessId,
            orderId,
            userId: ownerUserId,
            now: updatedAt,
          });
        }

        // Tarjeta de lealtad, en la MISMA transacción:
        // - Cancelar devuelve el premio canjeado y anula un sello vigente.
        // - Finalizar ("Listo" en local/para llevar) sella solo en modo automático o
        //   informa si se puede dar el sello a mano.
        let loyalty: OrderStatusLoyalty | null = null;
        if (status === 'CANCELLED') {
          await onOrderCancelledInTx(tx, {
            businessId: existing.businessId,
            orderId,
            userId: ownerUserId,
            now: updatedAt,
          });
        } else if (status === 'READY' && existing.fulfillmentType !== 'DELIVERY') {
          const auto = await autoStampOrderInTx(tx, {
            businessId: existing.businessId,
            orderId,
            createdByUserId: ownerUserId,
            now: updatedAt,
          });
          loyalty = statusLoyalty(auto, {
            status,
            fulfillmentType: existing.fulfillmentType,
            customerId: existing.customerId,
            total: existing.total.toNumber(),
          });
        }
        return {
          id: existing.id,
          businessId: existing.businessId,
          orderNumber: existing.orderNumber,
          status,
          updatedAt,
          statusRevision: existing._count.statusHistory + 1,
          loyalty,
        };
      }));
    timings.transactionMs = performance.now() - transactionStartedAt;
    publishStockAlerts(stockNotices);

    if (update) {
      const queueStartedAt = performance.now();
      setImmediate(() => {
        const deliveryStartedAt = performance.now();
        let connections = 0;
        try {
          connections = orderEventHub.publishOrderStatusUpdated({
            orderId: update.id,
            businessId: update.businessId,
            orderNumber: update.orderNumber,
            status: update.status,
            updatedAt: update.updatedAt,
            statusRevision: update.statusRevision,
          });
        } catch {
          // The database commit remains successful if an SSE consumer disconnects.
        } finally {
          console.info(
            JSON.stringify({
              type: 'order_status_sse_delivery',
              orderId: update.id,
              statusRevision: update.statusRevision,
              connections,
              deliveryMs: Number((performance.now() - deliveryStartedAt).toFixed(2)),
            }),
          );
        }
      });
      timings.eventQueueMs = performance.now() - queueStartedAt;
      if (cancelledDeliveryOrderId) {
        const businessId = update.businessId;
        const deliveryOrderId = cancelledDeliveryOrderId;
        setImmediate(() => {
          try {
            orderEventHub.publishDeliveryUpdated({
              orderId: deliveryOrderId,
              businessId,
              deliveryStatus: 'CANCELLED',
            });
          } catch {
            // Igual que arriba: el commit no depende del SSE.
          }
        });
      }
      // El total de la cuenta cambió: las mesas y el comensal se vuelven a leer en vivo.
      const tableOrder = cancelledTableOrder;
      if (tableOrder) {
        setImmediate(() => {
          try {
            orderEventHub.publishTablesUpdated({
              businessId: tableOrder.businessId,
              reason: 'order_cancelled',
              tableIds: tableOrder.tableId ? [tableOrder.tableId] : [],
            });
          } catch {
            // El commit no depende del SSE.
          }
        });
      }
    }
    return update;
  }

  /**
   * PENDING → PREPARING en un solo viaje a la base: valida negocio y estado, cambia el estado y
   * guarda el historial (con hora estrictamente posterior al último cambio). Mismo resultado que
   * la ruta completa, que para este cambio no tiene más efectos (inventario y lealtad son al
   * pasar a READY). Devuelve null si no aplicó.
   */
  private async startPreparing(
    ownerUserId: string,
    orderId: string,
    timings: OrderStatusTimings,
  ): Promise<{
    id: string;
    businessId: string;
    orderNumber: number;
    status: OrderStatus;
    updatedAt: Date;
    statusRevision: number;
    loyalty: OrderStatusLoyalty | null;
  } | null> {
    if (typeof this.prisma.$queryRaw !== 'function') return null;
    const startedAt = performance.now();
    const rows = await this.prisma.$queryRaw<
      { id: string; businessId: string; orderNumber: number; updatedAt: Date; revision: number }[]
    >(Prisma.sql`
      WITH target AS (
        SELECT o."id"
        FROM "Order" o
        WHERE o."id" = ${orderId}
          AND o."status" = 'PENDING'::"OrderStatus"
          AND EXISTS (
            SELECT 1 FROM "user" u WHERE u."id" = ${ownerUserId} AND u."businessId" = o."businessId"
          )
        FOR UPDATE
      ),
      previous AS (
        SELECT MAX(h."createdAt") AS "lastAt", COUNT(*)::int AS "total"
        FROM "OrderStatusHistory" h
        WHERE h."orderId" = ${orderId}
      ),
      changed AS (
        UPDATE "Order" o
        SET "status" = 'PREPARING'::"OrderStatus",
            "updatedAt" = GREATEST(
              now() AT TIME ZONE 'UTC',
              COALESCE((SELECT "lastAt" FROM previous) + interval '1 millisecond', now() AT TIME ZONE 'UTC')
            )
        FROM target
        WHERE o."id" = target."id"
        RETURNING o."id", o."businessId", o."orderNumber", o."updatedAt"
      ),
      history AS (
        INSERT INTO "OrderStatusHistory" ("id", "orderId", "status", "createdAt")
        SELECT ${randomUUID()}, c."id", 'PREPARING'::"OrderStatus", c."updatedAt"
        FROM changed c
        RETURNING "id"
      )
      SELECT c."id", c."businessId", c."orderNumber", c."updatedAt",
             (SELECT "total" FROM previous) + 1 AS "revision"
      FROM changed c, history
    `);
    timings.updateMs = performance.now() - startedAt;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      businessId: row.businessId,
      orderNumber: row.orderNumber,
      status: 'PREPARING',
      updatedAt: row.updatedAt,
      statusRevision: Number(row.revision),
      loyalty: null,
    };
  }

  async businessesWithPendingApprovals(): Promise<string[]> {
    const rows = await this.prisma.order.findMany({
      where: { status: 'PENDING_APPROVAL' },
      distinct: ['businessId'],
      select: { businessId: true },
    });
    return rows.map((row) => row.businessId);
  }

  async rejectPendingApprovals(
    businessId: string,
    reason: string,
    now: Date,
  ): Promise<OrderStatusUpdate[]> {
    const updates = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.order.findMany({
        where: { businessId, status: 'PENDING_APPROVAL' },
        select: {
          id: true,
          orderNumber: true,
          _count: { select: { statusHistory: true } },
        },
      });
      const result: OrderStatusUpdate[] = [];
      for (const order of pending) {
        // Cambio condicionado: si el mesero lo aceptó en este instante, se respeta su decisión.
        const changed = await tx.order.updateMany({
          where: { id: order.id, status: 'PENDING_APPROVAL' },
          data: { status: 'REJECTED', rejectedAt: now, rejectedReason: reason, updatedAt: now },
        });
        if (changed.count !== 1) continue;
        await releaseRequestBenefitsInTx(tx, { businessId, orderId: order.id, userId: null, now });
        await tx.orderStatusHistory.create({
          data: { orderId: order.id, status: 'REJECTED', createdAt: now },
        });
        result.push({
          id: order.id,
          businessId,
          orderNumber: order.orderNumber,
          status: 'REJECTED',
          updatedAt: now,
          statusRevision: order._count.statusHistory + 1,
          loyalty: null,
        });
      }
      return result;
    });
    for (const update of updates) publishStatusUpdate(update);
    return updates;
  }

  /**
   * El comensal cancela SU pedido mientras sigue esperando al mesero (libera un lugar del
   * límite de pendientes). Misma respuesta si el pedido no existe o es de otro comensal.
   */
  async cancelByDiner(dinerSessionId: string, orderId: string): Promise<OrderStatusUpdate> {
    const mine = { id: orderId, dinerSessionId };
    const update = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findFirst({
        where: mine,
        select: {
          id: true,
          businessId: true,
          orderNumber: true,
          status: true,
          _count: { select: { statusHistory: true } },
          statusHistory: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
        },
      });
      if (!existing) throw new DinerOrderNotFoundError();
      if (existing.status !== 'PENDING_APPROVAL') throw new DinerOrderNotCancellableError();
      const previousStatusAt = existing.statusHistory[0]?.createdAt.getTime() ?? 0;
      const updatedAt = new Date(Math.max(Date.now(), previousStatusAt + 1));
      const changed = await tx.order.updateMany({
        where: { ...mine, status: 'PENDING_APPROVAL' },
        // Sin cancelledByUserId: lo canceló el propio comensal, no el personal.
        data: { status: 'CANCELLED', updatedAt, cancelledAt: updatedAt },
      });
      // El mesero lo aceptó o rechazó justo antes.
      if (changed.count !== 1) throw new DinerOrderNotCancellableError();
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'CANCELLED', createdAt: updatedAt },
      });
      return {
        id: existing.id,
        businessId: existing.businessId,
        orderNumber: existing.orderNumber,
        status: 'CANCELLED' as OrderStatus,
        updatedAt,
        statusRevision: existing._count.statusHistory + 1,
        loyalty: null,
      } satisfies OrderStatusUpdate;
    });
    publishStatusUpdate(update);
    return update;
  }

  approve(ownerUserId: string, orderId: string) {
    return this.decideTableOrder(ownerUserId, orderId, { kind: 'approve' });
  }

  reject(ownerUserId: string, orderId: string, reason: string | null) {
    return this.decideTableOrder(ownerUserId, orderId, { kind: 'reject', reason });
  }

  async findTracking(token: string, now = new Date()): Promise<OrderTrackingRecord | null> {
    const row = await this.prisma.order.findUnique({
      where: { trackingToken: hashToken(token) },
      select: {
        orderNumber: true,
        status: true,
        fulfillmentType: true,
        createdAt: true,
        approvedAt: true,
        rejectedAt: true,
        rejectedReason: true,
        cancelledAt: true,
        cancelledReason: true,
        feedback: { select: { rating: true } },
        business: { select: { name: true, googleReviewLink: { select: { qrCode: true } } } },
      },
    });
    if (!row) return null;
    const status = row.status as OrderStatus;
    const state = trackingStateOf(status);
    return {
      orderNumber: row.orderNumber,
      state,
      status,
      fulfillmentType: row.fulfillmentType,
      businessName: row.business.name,
      createdAt: row.createdAt,
      decidedAt: row.approvedAt ?? row.rejectedAt ?? null,
      reason:
        state === 'REJECTED'
          ? row.rejectedReason
          : state === 'CANCELLED'
            ? row.cancelledReason
            : null,
      feedback: row.feedback ? { rating: row.feedback.rating } : null,
      canRate: canRateOrder(
        {
          status: row.status,
          fulfillmentType: row.fulfillmentType,
          createdAt: row.createdAt,
          hasFeedback: row.feedback !== null,
        },
        now,
      ),
      googleReviewQrCode: row.business.googleReviewLink?.qrCode ?? null,
    };
  }

  /**
   * Aceptar o rechazar una solicitud de cliente (menú público o QR de mesa). Cambio
   * condicionado a PENDING_APPROVAL: si dos personas responden a la vez, solo una gana y la
   * otra recibe 409 (también si la misma persona pulsa dos veces).
   */
  private async decideTableOrder(
    ownerUserId: string,
    orderId: string,
    decision: { kind: 'approve' } | { kind: 'reject'; reason: string | null },
  ): Promise<OrderStatusUpdate | null> {
    const to: OrderStatus = decision.kind === 'approve' ? 'PENDING' : 'REJECTED';
    const owned = { id: orderId, business: { users: { some: { id: ownerUserId } } } };
    const update = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findFirst({
        where: owned,
        select: {
          id: true,
          businessId: true,
          orderNumber: true,
          status: true,
          tableSessionId: true,
          _count: { select: { statusHistory: true } },
          statusHistory: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
        },
      });
      if (!existing) return null;
      if (existing.status !== 'PENDING_APPROVAL')
        throw new OrderInvalidStatusTransitionError(existing.status, to);
      const previousStatusAt = existing.statusHistory[0]?.createdAt.getTime() ?? 0;
      const updatedAt = new Date(Math.max(Date.now(), previousStatusAt + 1));
      const changed = await tx.order.updateMany({
        where: { ...owned, status: 'PENDING_APPROVAL' },
        data:
          decision.kind === 'approve'
            ? { status: 'PENDING', approvedAt: updatedAt, approvedByUserId: ownerUserId, updatedAt }
            : {
                status: 'REJECTED',
                rejectedAt: updatedAt,
                rejectedByUserId: ownerUserId,
                rejectedReason: decision.reason,
                updatedAt,
              },
      });
      if (changed.count !== 1) throw new OrderInvalidStatusTransitionError(existing.status, to);
      // Rechazado: el cliente recupera su premio de lealtad y su descuento.
      if (decision.kind === 'reject')
        await releaseRequestBenefitsInTx(tx, {
          businessId: existing.businessId,
          orderId,
          userId: ownerUserId,
          now: updatedAt,
        });
      // Aceptar un pedido del QR implica que el personal vio la mesa: quita "verificar".
      if (decision.kind === 'approve' && existing.tableSessionId)
        await tx.tableSession.updateMany({
          where: { id: existing.tableSessionId, openedByDiner: true, verifiedAt: null },
          data: { verifiedAt: updatedAt, verifiedByUserId: ownerUserId },
        });
      await tx.orderStatusHistory.create({
        data: { orderId, status: to as PrismaOrderStatus, createdAt: updatedAt },
      });
      return {
        id: existing.id,
        businessId: existing.businessId,
        orderNumber: existing.orderNumber,
        status: to,
        updatedAt,
        statusRevision: existing._count.statusHistory + 1,
        loyalty: null,
      } satisfies OrderStatusUpdate;
    });
    if (update) publishStatusUpdate(update);
    return update;
  }
}

/**
 * Solicitud rechazada (por el personal o al cerrar): el cliente no pierde lo que usó en ella.
 * Su premio de lealtad vuelve a estar disponible y su descuento personal vuelve a su cartera.
 */
async function releaseRequestBenefitsInTx(
  tx: Prisma.TransactionClient,
  input: { businessId: string; orderId: string; userId: string | null; now: Date },
) {
  await onOrderCancelledInTx(tx, input);
  await tx.customerDiscount.updateMany({
    where: { businessId: input.businessId, usedOrderId: input.orderId, status: 'USED' },
    data: { status: 'AVAILABLE', usedAt: null, usedOrderId: null },
  });
}

/** Aviso en vivo a la comanda. Igual que updateStatus: nunca cambia el resultado ya guardado. */
function publishStatusUpdate(update: OrderStatusUpdate) {
  setImmediate(() => {
    try {
      orderEventHub.publishOrderStatusUpdated({
        orderId: update.id,
        businessId: update.businessId,
        orderNumber: update.orderNumber,
        status: update.status,
        updatedAt: update.updatedAt,
        statusRevision: update.statusRevision,
      });
    } catch {
      // El commit no depende del SSE.
    }
  });
}

type OrderItemOptionInput = {
  name: string;
  groupName: string | null;
  price: number;
  /** Catalog option the customer picked; inventory uses it to find the option's recipe. */
  productOptionId?: string | null;
  globalOptionId?: string | null;
};

function globalOptionIdsOf(product: {
  globalOptionGroups?: { group: { options: { id: string }[] } }[];
}) {
  return new Set(
    (product.globalOptionGroups ?? []).flatMap((link) =>
      link.group.options.map((option) => option.id),
    ),
  );
}

function optionSource(globalOptionIds: Set<string>, optionId: string) {
  return globalOptionIds.has(optionId)
    ? { globalOptionId: optionId }
    : { productOptionId: optionId };
}

/** Resumen de lealtad para la respuesta de "Listo" (aviso del sello en la comanda). */
function statusLoyalty(
  auto: Awaited<ReturnType<typeof autoStampOrderInTx>>,
  order: Parameters<typeof orderStampBlocker>[0],
): OrderStatusLoyalty | null {
  const { program, outcome } = auto;
  if (!program) return null;
  if (program.stampMode === 'MANUAL') {
    return { mode: 'MANUAL', stamped: null, eligible: orderStampBlocker(order, program) === null };
  }
  const stamped =
    outcome && (outcome.kind === 'STAMPED' || outcome.kind === 'ALREADY_STAMPED')
      ? {
          customerFirstName: outcome.customerFirstName,
          // Al completar, el conteo vuelve a 0: se informa la posición del sello (8 de 8).
          stampsCount: outcome.stamp.position,
          stampsRequired: outcome.card.stampsRequired,
          completed: outcome.reward !== null,
          rewardLabel: outcome.reward?.label ?? null,
        }
      : null;
  return { mode: 'AUTO', stamped, eligible: false };
}

/** Estados donde la comanda junta las rondas de una mesa; en el historial van sueltos. */
const ORDER_STATUS_VALUES: readonly OrderStatus[] = [
  'PENDING',
  'PREPARING',
  'READY',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'PENDING_APPROVAL',
  'REJECTED',
];

const GROUPABLE_STATUSES: readonly OrderStatus[] = [
  'PENDING_APPROVAL',
  'PENDING',
  'PREPARING',
  'READY',
];
/**
 * Bandeja de solicitudes de clientes. Por aceptar: de la más antigua a la más reciente (nadie
 * se queda esperando al fondo). Respondidas: la decisión más reciente primero. Aceptadas son
 * las que pidió un cliente y el restaurante aceptó (lo capturado por el personal no cuenta).
 */
const requestsFilter = {
  pending: { status: 'PENDING_APPROVAL' },
  approved: { source: 'PUBLIC', approvedAt: { not: null } },
  rejected: { status: 'REJECTED' },
} satisfies Record<NonNullable<ListOrdersDTO['requests']>, Prisma.OrderWhereInput>;
const requestsOrder = {
  pending: [{ createdAt: 'asc' }, { id: 'asc' }],
  approved: [{ approvedAt: 'desc' }, { id: 'desc' }],
  rejected: [{ rejectedAt: 'desc' }, { id: 'desc' }],
} satisfies Record<NonNullable<ListOrdersDTO['requests']>, Prisma.OrderOrderByWithRelationInput[]>;
/** Tablero de cocina: lo que aún requiere trabajo o entrega (READY sin entregar). */
const kitchenActiveFilter: Prisma.OrderWhereInput[] = [
  { status: { in: ['PENDING', 'PREPARING'] } },
  { status: 'READY', handedOverAt: null },
];

function isGroupableStatus(status: OrderStatus | undefined): boolean {
  return status === undefined || GROUPABLE_STATUSES.includes(status);
}

async function toDomain(
  row: Prisma.OrderGetPayload<{ include: typeof orderInclude }>,
): Promise<Order> {
  const props: OrderProps = {
    id: row.id,
    businessId: row.businessId,
    customerId: row.customerId,
    orderNumber: row.orderNumber,
    status: row.status as OrderStatus,
    source: row.source as OrderSource,
    fulfillmentType: row.fulfillmentType ?? 'DINE_IN',
    paymentMethod: (row.paymentMethod ?? 'CASH') as OrderPaymentMethod,
    subtotal: row.subtotal.toNumber(),
    discountAmount: row.discountAmount?.toNumber() ?? 0,
    total: row.total.toNumber(),
    version: row.version,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice.toNumber(),
      unitPriceOriginal: item.unitPriceOriginal?.toNumber?.() ?? item.unitPrice.toNumber(),
      unitPriceFinal: item.unitPriceFinal?.toNumber?.() ?? item.unitPrice.toNumber(),
      discountAmount: item.discountAmount?.toNumber?.() ?? 0,
      discountId: item.discountId,
      discountLabel: item.discountLabel,
      quantity: item.quantity,
      subtotal: item.subtotal.toNumber(),
      options: item.options.map((option) => ({
        id: option.id,
        optionId: option.productOptionId ?? option.globalOptionId ?? null,
        name: option.name,
        groupName: option.groupName,
        price: option.price.toNumber(),
      })),
      removedIngredients: (item.removedIngredients ?? []).map((removed) => ({
        ingredientId: removed.ingredientId,
        name: removed.name,
      })),
      notes: item.notes ?? null,
      packagingUnitPrice: item.packagingUnitPrice?.toNumber?.() ?? 0,
    })),
    statusHistory: row.statusHistory.map((entry) => ({
      status: entry.status as OrderStatus,
      createdAt: entry.createdAt,
    })),
    deliveryFee: row.deliveryFee?.toNumber?.() ?? 0,
    packagingFee: row.packagingFee?.toNumber?.() ?? 0,
    packagingWaived: row.packagingWaived ?? false,
    delivery:
      row.fulfillmentType === 'DELIVERY' && row.deliveryLatitude && row.deliveryLongitude
        ? {
            address: row.deliveryAddress ?? null,
            neighborhood: row.deliveryNeighborhood ?? null,
            reference: row.deliveryReference ?? null,
            latitude: row.deliveryLatitude.toNumber(),
            longitude: row.deliveryLongitude.toNumber(),
            distanceKm: row.deliveryDistanceKm?.toNumber() ?? 0,
          }
        : null,
    transferConfirmedAt: row.transferConfirmedAt ?? null,
    dispatch: row.delivery
      ? {
          status: row.delivery.status,
          offerCreatedAt: new Date(row.delivery.offerExpiresAt.getTime() - OFFER_TTL_MS),
          offerExpiresAt: row.delivery.offerExpiresAt,
          acceptedAt: row.delivery.acceptedAt,
          handedOffAt: row.delivery.handedOffAt,
          deliveredAt: row.delivery.deliveredAt,
          failedAt: row.delivery.failedAt,
          cancelledAt: row.delivery.cancelledAt,
          failureReason: row.delivery.failureReason,
          foodTotal: row.delivery.foodTotal.toNumber(),
          deliveryFee: row.delivery.deliveryFee.toNumber(),
          paymentMethod: row.delivery.paymentMethod,
          amountCourierAdvances: row.delivery.amountCourierAdvances.toNumber(),
          amountCourierCollects: row.delivery.amountCourierCollects.toNumber(),
          courier: row.delivery.courier,
        }
      : null,
    loyaltyDiscountAmount: row.loyaltyDiscountAmount?.toNumber?.() ?? 0,
    loyaltyReward: row.loyaltyReward
      ? {
          id: row.loyaltyReward.id,
          type: row.loyaltyReward.rewardType,
          label: row.loyaltyReward.rewardLabel,
          active:
            row.loyaltyReward.status === 'REDEEMED' && row.loyaltyReward.redeemedOrderId === row.id,
        }
      : null,
    loyaltyStamp: row.loyaltyStamps?.[0] ?? null,
    table: row.table ? { id: row.table.id, number: row.table.number } : null,
    tableSessionId: row.tableSessionId ?? null,
    dinerSessionId: row.dinerSessionId ?? null,
    approvedAt: row.approvedAt ?? null,
    rejectedAt: row.rejectedAt ?? null,
    rejectedReason: row.rejectedReason ?? null,
    cancelledAt: row.cancelledAt ?? null,
    cancelledReason: row.cancelledReason ?? null,
    handedOverAt: row.handedOverAt ?? null,
  };
  return Order.create(props);
}

async function quoteOrderDelivery(
  tx: Prisma.TransactionClient,
  businessId: string,
  source: OrderSource,
  input: CreateOrderDTO,
) {
  // El pedido manual del restaurante no maneja domicilio (fuera de alcance).
  if (source !== 'PUBLIC' || !input.delivery || input.expectedDeliveryFee === undefined) {
    throw new DeliveryDestinationInvalidError();
  }
  const settings = await loadDeliverySettings(tx, businessId);
  if (!settings) throw new OrderBusinessNotFoundError();
  return confirmDeliveryQuote(
    settings,
    { latitude: input.delivery.latitude, longitude: input.delivery.longitude },
    input.expectedDeliveryFee,
  );
}
