import { describe, expect, it } from 'vitest';
import { isKitchenStepBack, isStatusChangeAllowed } from './statusTransitions.js';

const plain = { isDeliveryOrder: false, deliveryStatus: null };

describe('isStatusChangeAllowed', () => {
  it('lets kitchen move one stage forward', () => {
    expect(isStatusChangeAllowed('PENDING', 'PREPARING', plain)).toBe(true);
    expect(isStatusChangeAllowed('PREPARING', 'READY', plain)).toBe(true);
  });

  it('lets kitchen move one stage back while the order is still in the kitchen', () => {
    expect(isStatusChangeAllowed('PREPARING', 'PENDING', plain)).toBe(true);
    expect(isStatusChangeAllowed('READY', 'PREPARING', plain)).toBe(true);
  });

  it('never skips a stage', () => {
    expect(isStatusChangeAllowed('PENDING', 'READY', plain)).toBe(false);
    expect(isStatusChangeAllowed('READY', 'PENDING', plain)).toBe(false);
  });

  it('refuses to bring back an order already handed over to the customer', () => {
    expect(isStatusChangeAllowed('READY', 'PREPARING', { ...plain, handedOver: true })).toBe(false);
  });

  it('refuses to move back an order whose delivery is requested or under way', () => {
    for (const deliveryStatus of ['PENDING', 'ACCEPTED', 'PICKED_UP']) {
      const context = { isDeliveryOrder: true, deliveryStatus };
      expect(isStatusChangeAllowed('READY', 'PREPARING', context)).toBe(false);
      expect(isStatusChangeAllowed('PREPARING', 'PENDING', context)).toBe(false);
    }
    // Sin entrega pedida (o ya cancelada) sí puede regresar.
    for (const deliveryStatus of [null, 'CANCELLED']) {
      const context = { isDeliveryOrder: true, deliveryStatus };
      expect(isStatusChangeAllowed('READY', 'PREPARING', context)).toBe(true);
    }
  });

  it('keeps the cancellation rules', () => {
    expect(isStatusChangeAllowed('PENDING', 'CANCELLED', plain)).toBe(true);
    expect(isStatusChangeAllowed('PREPARING', 'CANCELLED', plain)).toBe(true);
    expect(isStatusChangeAllowed('READY', 'CANCELLED', plain)).toBe(false);
    expect(
      isStatusChangeAllowed('READY', 'CANCELLED', { ...plain, inOpenTableSession: true }),
    ).toBe(true);
    expect(
      isStatusChangeAllowed('READY', 'CANCELLED', { isDeliveryOrder: true, deliveryStatus: null }),
    ).toBe(true);
    expect(
      isStatusChangeAllowed('READY', 'CANCELLED', {
        isDeliveryOrder: true,
        deliveryStatus: 'PICKED_UP',
      }),
    ).toBe(false);
    expect(
      isStatusChangeAllowed('OUT_FOR_DELIVERY', 'CANCELLED', {
        isDeliveryOrder: true,
        deliveryStatus: 'FAILED',
      }),
    ).toBe(true);
  });

  it('leaves delivery and table-approval states to their own flows', () => {
    expect(isStatusChangeAllowed('OUT_FOR_DELIVERY', 'READY', plain)).toBe(false);
    expect(isStatusChangeAllowed('DELIVERED', 'READY', plain)).toBe(false);
    expect(isStatusChangeAllowed('PENDING_APPROVAL', 'PENDING', plain)).toBe(false);
    expect(isStatusChangeAllowed('CANCELLED', 'PENDING', plain)).toBe(false);
  });
});

describe('isKitchenStepBack', () => {
  it('only recognizes one-stage moves back', () => {
    expect(isKitchenStepBack('PREPARING', 'PENDING')).toBe(true);
    expect(isKitchenStepBack('READY', 'PREPARING')).toBe(true);
    expect(isKitchenStepBack('READY', 'PENDING')).toBe(false);
    expect(isKitchenStepBack('PENDING', 'PREPARING')).toBe(false);
  });
});
