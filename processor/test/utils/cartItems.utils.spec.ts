import { describe, expect, it } from '@jest/globals';
import { Cart } from '@commercetools/connect-payments-sdk';
import { matchesECCartItems } from '../../src/utils/cartItems.utils';
import { ECTransactionOrderDetailsShoppingCartInformation } from '../../src/types/payment.types';

const lineItem = (sku: string | undefined, quantity: number, centAmount: number) => ({
  variant: { sku },
  quantity,
  price: { value: { centAmount, currencyCode: 'EUR', fractionDigits: 2 } },
});

const cartWith = (...lineItems: ReturnType<typeof lineItem>[]) => ({ lineItems }) as unknown as Cart;

const ecItem = (
  sku: string | undefined,
  quantity: number,
  price: number,
): ECTransactionOrderDetailsShoppingCartInformation => ({
  productName: 'name',
  quantity,
  price,
  ...(sku !== undefined && { articleNumber: [{ numberType: 'GTIN', number: sku }] }),
});

describe('matchesECCartItems', () => {
  it('matches the same items in another order', () => {
    const cart = cartWith(lineItem('A', 2, 12999), lineItem('B', 1, 5000));

    expect(matchesECCartItems(cart, [ecItem('B', 1, 50), ecItem('A', 2, 129.99)])).toBe(true);
  });

  it('fails when an item was swapped for another SKU at the same price', () => {
    expect(matchesECCartItems(cartWith(lineItem('C', 1, 10000)), [ecItem('A', 1, 100)])).toBe(false);
  });

  it('fails on a different quantity', () => {
    expect(matchesECCartItems(cartWith(lineItem('A', 3, 10000)), [ecItem('A', 2, 100)])).toBe(false);
  });

  it('fails on a different unit price', () => {
    expect(matchesECCartItems(cartWith(lineItem('A', 1, 9000)), [ecItem('A', 1, 100)])).toBe(false);
  });

  it('matches 19.99 EUR against 1999 cents', () => {
    expect(matchesECCartItems(cartWith(lineItem('A', 1, 1999)), [ecItem('A', 1, 19.99)])).toBe(true);
  });

  it('matches line items without SKU on both sides', () => {
    expect(matchesECCartItems(cartWith(lineItem(undefined, 1, 1000)), [ecItem(undefined, 1, 10)])).toBe(true);
  });

  it('matches a cart without line items when easyCredit has none', () => {
    expect(matchesECCartItems(cartWith(), undefined)).toBe(true);
  });

  it('fails a cart with line items when easyCredit has none', () => {
    expect(matchesECCartItems(cartWith(lineItem('A', 1, 1000)), undefined)).toBe(false);
  });

  it('fails when a SKU appears once in the cart but twice at easyCredit', () => {
    const cart = cartWith(lineItem('A', 1, 1000), lineItem('B', 1, 1000));

    expect(matchesECCartItems(cart, [ecItem('A', 1, 10), ecItem('A', 1, 10)])).toBe(false);
  });
});
