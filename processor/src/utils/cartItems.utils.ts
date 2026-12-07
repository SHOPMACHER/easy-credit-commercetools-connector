import { Cart } from '@commercetools/connect-payments-sdk';
import { ECTransactionOrderDetailsShoppingCartInformation } from '../types/payment.types';
import { eurToCents } from './app.utils';

const itemKey = (sku: string | number | undefined, quantity: number, cents: number) =>
  `${sku ?? ''}|${quantity}|${cents}`;

// Only line items go to easyCredit; custom line items are covered by the total check.
export const matchesECCartItems = (
  cart: Cart,
  ecItems: ECTransactionOrderDetailsShoppingCartInformation[] | null | undefined,
): boolean => {
  const cartKeys = (cart.lineItems ?? [])
    .map((item) => itemKey(item.variant?.sku, item.quantity, item.price.value.centAmount))
    .sort((a, b) => a.localeCompare(b));
  const ecKeys = (ecItems ?? [])
    .map((item) =>
      itemKey(
        item.articleNumber?.find(({ numberType }) => numberType === 'GTIN')?.number,
        item.quantity,
        eurToCents(item.price),
      ),
    )
    .sort((a, b) => a.localeCompare(b));

  return cartKeys.length === ecKeys.length && cartKeys.every((key, index) => key === ecKeys[index]);
};
