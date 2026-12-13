import { describe, expect, it } from 'vitest';
import { packagingApplies, packagingCount, packagingFee, packagingUnitPrice } from './packaging.js';

describe('packagingApplies', () => {
  it('charges only takeout and delivery orders of businesses that enabled it', () => {
    expect(
      packagingApplies({ enabled: true, fulfillmentType: 'PICKUP', isTableOrder: false }),
    ).toBe(true);
    expect(
      packagingApplies({ enabled: true, fulfillmentType: 'DELIVERY', isTableOrder: false }),
    ).toBe(true);
    expect(
      packagingApplies({ enabled: true, fulfillmentType: 'DINE_IN', isTableOrder: false }),
    ).toBe(false);
    expect(
      packagingApplies({ enabled: false, fulfillmentType: 'PICKUP', isTableOrder: false }),
    ).toBe(false);
  });

  it('never charges table orders', () => {
    expect(packagingApplies({ enabled: true, fulfillmentType: 'PICKUP', isTableOrder: true })).toBe(
      false,
    );
  });
});

describe('packagingUnitPrice', () => {
  it('uses the product price and falls back to its category', () => {
    expect(packagingUnitPrice(8, 5)).toBe(8);
    expect(packagingUnitPrice(null, 5)).toBe(5);
    expect(packagingUnitPrice(undefined, null)).toBe(0);
  });

  it('lets a product opt out with 0 even if its category charges', () => {
    expect(packagingUnitPrice(0, 5)).toBe(0);
  });
});

describe('packagingFee', () => {
  const items = [
    { packagingUnitPrice: 8, quantity: 3 },
    { packagingUnitPrice: 0, quantity: 2 },
    { packagingUnitPrice: 2.5, quantity: 1 },
  ];

  it('adds unit packaging times quantity', () => {
    expect(packagingFee(items, false)).toBe(26.5);
  });

  it('is 0 when staff waived it, but still counts what to pack', () => {
    expect(packagingFee(items, true)).toBe(0);
    expect(packagingCount(items)).toBe(4);
  });
});
