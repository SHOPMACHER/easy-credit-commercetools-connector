import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Cart, Errorx, Payment } from '@commercetools/connect-payments-sdk';
import {
  handleAuthorizeECPayment,
  handleCreateExpressPayment,
  handleCreatePayment,
} from '../../src/services/payment.service';
import { resetWebshopInfoCache } from '../../src/services/webshop.service';
import { resetPaymentTypeRestrictionCache } from '../../src/services/paymentTypeRestriction.service';
import {
  findCartByPaymentId,
  getCartById,
  getCartByPaymentId,
  updateCart,
} from '../../src/commercetools/cart.commercetools';
import { createPayment, getPaymentById, updatePayment } from '../../src/commercetools/payment.commercetools';
import { isPaymentCustomTypeReady } from '../../src/commercetools/customFields.commercetools';
import { getCustomObjectByKey } from '../../src/commercetools/customObject.commercetools';
import { getMatchingShippingMethods } from '../../src/commercetools/shippingMethod.commercetools';
import { initEasyCreditClient } from '../../src/client/easycredit.client';
import { ECTransactionPaymentType } from '../../src/types/payment.types';

// Runs the real service and validators (TEBA-300); commercetools and easyCredit are stateful fakes.
jest.mock('../../src/commercetools/cart.commercetools');
jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/client/easycredit.client');
jest.mock('../../src/commercetools/customObject.commercetools');
jest.mock('../../src/commercetools/productType.commercetools');
jest.mock('../../src/commercetools/customFields.commercetools');
jest.mock('../../src/commercetools/order.commercetools');
jest.mock('../../src/commercetools/customer.commercetools');
jest.mock('../../src/commercetools/shippingMethod.commercetools');

type AnyFn = (...args: any[]) => any;
type Action = Record<string, any>;
type Store = { cart: Record<string, any>; payments: Map<string, Record<string, any>> };
type ECTransaction = {
  status: string;
  orderValue: number;
  items: unknown[];
  shippingAddress?: unknown;
  invoiceAddress?: unknown;
};

const INSTALLMENT = ECTransactionPaymentType.ECTransactionInstallmentPayment;
const redirectLinks = {
  urlSuccess: 'https://shop.example.com/success',
  urlCancellation: 'https://shop.example.com/cart',
  urlDenial: 'https://shop.example.com/cart',
};
const shopRelationship = { customerStatus: 'NEW_CUSTOMER' as const, customerSince: '2024-01-01', numberOfOrders: 0 };
const address = {
  firstName: 'Max',
  lastName: 'Mustermann',
  streetName: 'Hauptstr.',
  streetNumber: '1',
  postalCode: '10115',
  city: 'Berlin',
  country: 'DE',
};

const lineItem = (sku: string, quantity: number, centAmount: number) => ({
  productType: { typeId: 'product-type', id: 'pt-physical' },
  name: { de: sku },
  variant: { sku },
  quantity,
  price: { value: { centAmount, currencyCode: 'EUR', fractionDigits: 2 } },
});

let store: Store;
let ecTransactions: Map<string, ECTransaction>;
let seq: number;

const client = {
  getWebshopInfo: jest.fn<AnyFn>(),
  createPayment: jest.fn<AnyFn>(),
  getPayment: jest.fn<AnyFn>(),
  authorizePayment: jest.fn<AnyFn>(),
};

const setCart = (lineItems: ReturnType<typeof lineItem>[], extra: Record<string, unknown> = {}) => {
  store.cart = {
    ...store.cart,
    version: store.cart.version + 1,
    lineItems,
    totalPrice: {
      currencyCode: 'EUR',
      fractionDigits: 2,
      centAmount: lineItems.reduce((sum, item) => sum + item.quantity * item.price.value.centAmount, 0),
    },
    ...extra,
  };
};

const applyCartAction = (cart: Record<string, any>, action: Action): Record<string, any> => {
  const payments = cart.paymentInfo?.payments ?? [];
  switch (action.action) {
    case 'freezeCart':
      return { ...cart, cartState: 'Frozen', freezeStrategy: action.strategy ?? 'SoftFreeze' };
    case 'unfreezeCart':
      return { ...cart, cartState: 'Active', freezeStrategy: undefined };
    case 'addPayment':
      return { ...cart, paymentInfo: { payments: [...payments, action.payment] } };
    case 'removePayment':
      return {
        ...cart,
        paymentInfo: { payments: payments.filter(({ id }: { id: string }) => id !== action.payment.id) },
      };
    case 'setShippingAddress':
      return { ...cart, shippingAddress: action.address };
    case 'setShippingMethod':
      return {
        ...cart,
        shippingInfo: action.shippingMethod
          ? { shippingMethod: { typeId: 'shipping-method', ...action.shippingMethod } }
          : undefined,
      };
    default:
      return cart;
  }
};

const applyPaymentAction = (payment: Record<string, any>, action: Action): Record<string, any> => {
  const withTransaction = (id: string, change: (tx: Record<string, any>) => Record<string, any>) => ({
    ...payment,
    transactions: payment.transactions.map((tx: Record<string, any>) => (tx.id === id ? change(tx) : tx)),
  });
  switch (action.action) {
    case 'addTransaction':
      return {
        ...payment,
        transactions: [
          ...payment.transactions,
          {
            ...action.transaction,
            id: `tx-${++seq}`,
            custom: action.transaction.custom && {
              type: { typeId: 'type', id: 'tx-type' },
              fields: { ...action.transaction.custom.fields },
            },
          },
        ],
      };
    case 'changeTransactionState':
      return withTransaction(action.transactionId, (tx) => ({ ...tx, state: action.state }));
    case 'setTransactionCustomField':
      return withTransaction(action.transactionId, (tx) => ({
        ...tx,
        custom: { ...tx.custom, fields: { ...tx.custom?.fields, [action.name]: action.value } },
      }));
    case 'changeAmountPlanned':
      return { ...payment, amountPlanned: action.amount };
    default:
      return payment;
  }
};

const cartOf = (paymentId: string) =>
  store.cart.paymentInfo?.payments?.some(({ id }: { id: string }) => id === paymentId)
    ? (store.cart as Cart)
    : undefined;

const transactionOf = (paymentId: string) =>
  (store.payments.get(paymentId)?.transactions ?? [])
    .filter((tx: { state: string }) => tx.state !== 'Failure')
    .at(-1) ?? store.payments.get(paymentId)?.transactions.at(-1);

beforeEach(() => {
  jest.clearAllMocks();
  resetWebshopInfoCache();
  resetPaymentTypeRestrictionCache();
  seq = 0;
  ecTransactions = new Map();
  store = {
    cart: {
      id: 'cart-1',
      version: 1,
      cartState: 'Active',
      shippingMode: 'Single',
      shipping: [],
      itemShippingAddresses: [],
      customLineItems: [],
      lineItems: [],
      totalPrice: { currencyCode: 'EUR', centAmount: 0, fractionDigits: 2 },
      paymentInfo: { payments: [] },
    },
    payments: new Map(),
  };

  jest.mocked(getCartById).mockImplementation(async () => store.cart as Cart);
  jest.mocked(getCartByPaymentId).mockImplementation(async (paymentId: string) => {
    const cart = cartOf(paymentId);
    if (!cart) {
      throw new Errorx({ code: 'CartNotFound', message: 'no cart', httpErrorStatus: 404 });
    }
    return cart;
  });
  jest.mocked(findCartByPaymentId).mockImplementation(async (paymentId: string) => cartOf(paymentId));
  jest.mocked(updateCart).mockImplementation(async (cart, actions) => {
    if (cart.version !== store.cart.version) {
      throw new Errorx({ code: 'ConcurrentModification', message: 'version', httpErrorStatus: 409 });
    }
    store.cart = (actions as Action[]).reduce(applyCartAction, { ...store.cart, version: store.cart.version + 1 });
    return store.cart as Cart;
  });
  jest.mocked(createPayment).mockImplementation(async (draft) => {
    const payment = {
      id: `payment-${++seq}`,
      version: 1,
      amountPlanned: draft.amountPlanned,
      paymentMethodInfo: draft.paymentMethodInfo,
      custom: draft.custom && { type: { typeId: 'type', id: 'payment-type' }, fields: { ...draft.custom.fields } },
      transactions: [],
    };
    store.payments.set(payment.id, payment);
    return payment as unknown as Payment;
  });
  jest.mocked(getPaymentById).mockImplementation(async (id: string) => store.payments.get(id) as unknown as Payment);
  jest.mocked(updatePayment).mockImplementation(async (payment, actions) => {
    const current = store.payments.get(payment.id) as Record<string, any>;
    if (payment.version !== current.version) {
      throw new Errorx({ code: 'ConcurrentModification', message: 'version', httpErrorStatus: 409 });
    }
    const updated = (actions as Action[]).reduce(applyPaymentAction, { ...current, version: current.version + 1 });
    store.payments.set(payment.id, updated);
    return updated as unknown as Payment;
  });

  client.getWebshopInfo.mockResolvedValue({
    availability: true,
    installmentPaymentActive: true,
    minInstallmentValue: 200,
    maxInstallmentValue: 10000,
    billPaymentActive: true,
    minBillingValue: 50,
    maxBillingValue: 5000,
  });
  client.createPayment.mockImplementation(async (body: any) => {
    const technicalTransactionId = `tech-${++seq}`;
    ecTransactions.set(technicalTransactionId, {
      status: 'OPEN',
      orderValue: body.orderDetails.orderValue,
      items: body.orderDetails.shoppingCartInformation,
      // Regular payments send the addresses at create, express payments get them on the easyCredit page.
      shippingAddress: body.orderDetails.shippingAddress,
      invoiceAddress: body.orderDetails.invoiceAddress,
    });
    return {
      technicalTransactionId,
      transactionId: `ec-${seq}`,
      redirectUrl: 'https://easycredit.example.com',
      transactionInformation: { status: 'OPEN', decision: { decisionOutcome: 'POSITIVE', decisionOutcomeText: '' } },
    };
  });
  client.getPayment.mockImplementation(async (technicalTransactionId: string) => {
    const tx = ecTransactions.get(technicalTransactionId) as ECTransaction;
    return {
      status: tx.status,
      decision: { transactionId: technicalTransactionId, orderValue: tx.orderValue, decisionOutcome: 'POSITIVE' },
      transaction: {
        financingTerm: 12,
        paymentType: 'INSTALLMENT_PAYMENT',
        orderDetails: {
          orderValue: tx.orderValue,
          orderId: 'order',
          shoppingCartInformation: tx.items,
          shippingAddress: tx.shippingAddress,
          invoiceAddress: tx.invoiceAddress ?? tx.shippingAddress,
        },
      },
    };
  });
  client.authorizePayment.mockResolvedValue(true);
  jest.mocked(initEasyCreditClient).mockReturnValue(client as unknown as ReturnType<typeof initEasyCreditClient>);
  jest.mocked(isPaymentCustomTypeReady).mockResolvedValue(true);
  jest.mocked(getMatchingShippingMethods).mockResolvedValue([]);
  jest
    .mocked(getCustomObjectByKey)
    .mockResolvedValue({ value: 'https://connector.example.com' } as Awaited<ReturnType<typeof getCustomObjectByKey>>);
});

const ecTransactionOf = (paymentId: string) =>
  ecTransactions.get(transactionOf(paymentId)?.custom?.fields.easyCreditTechnicalTransactionId) as ECTransaction;

describe('browser back from the easyCredit page (TEBA-300)', () => {
  it('leaves the cart editable after express create, back and a cart change, and starts a new attempt', async () => {
    setCart([lineItem('A', 2, 12999)]);

    const first = await handleCreateExpressPayment('cart-1', redirectLinks, INSTALLMENT);
    expect(store.cart.cartState).toBe('Active');

    // Back on the shop: the shopper adds an item, which commercetools only accepts on an Active cart.
    setCart([lineItem('A', 2, 12999), lineItem('B', 1, 5000)]);
    const second = await handleCreateExpressPayment('cart-1', redirectLinks, INSTALLMENT);

    expect(transactionOf(first.paymentId).state).toBe('Failure');
    expect(store.cart.cartState).toBe('Active');
    expect(store.cart.paymentInfo.payments.map(({ id }: { id: string }) => id)).toEqual([second.paymentId]);
    expect(ecTransactionOf(second.paymentId).orderValue).toBe(309.98);
  });

  it('unfreezes the cart for the next attempt after the authorization request failed', async () => {
    setCart([lineItem('A', 2, 12999)], {
      billingAddress: address,
      shippingAddress: address,
      customerEmail: 'max@example.com',
    });

    const first = await handleCreatePayment('cart-1', redirectLinks, shopRelationship, INSTALLMENT);
    ecTransactionOf(first.paymentId).status = 'PREAUTHORIZED';
    client.authorizePayment.mockRejectedValueOnce(
      new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
    );

    await expect(handleAuthorizeECPayment(first.paymentId)).rejects.toMatchObject({ httpErrorStatus: 503 });
    expect(store.cart.cartState).toBe('Frozen');
    expect(transactionOf(first.paymentId).state).toBe('Initial');

    // Back on the shop: easyCredit did not authorize the first attempt, so a new create may discard it.
    await handleCreatePayment('cart-1', redirectLinks, shopRelationship, INSTALLMENT);

    expect(transactionOf(first.paymentId).state).toBe('Failure');
    expect(store.cart.cartState).toBe('Active');
  });
});
