import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Errorx } from '@commercetools/connect-payments-sdk';
import {
  cartAddressHash,
  handleAuthorizeECPayment,
  handleAuthorizePayment,
  handleGetPayment,
} from '../../src/services/payment.service';
import { findCartByPaymentId, getCartByPaymentId, updateCart } from '../../src/commercetools/cart.commercetools';
import { getPaymentById, updatePayment } from '../../src/commercetools/payment.commercetools';
import { initEasyCreditClient } from '../../src/client/easycredit.client';
import { log } from '../../src/libs/logger';
import { getPaymentTypesAvailability } from '../../src/services/webshop.service';
import { getPaymentTypeExclusion } from '../../src/services/paymentTypeRestriction.service';
import { getShippingAddress, getShippingDestinations, mapAddress } from '../../src/utils/map.utils';

jest.mock('../../src/commercetools/cart.commercetools');

// The cart release looks the cart up without throwing; the tests set the cart through getCartByPaymentId.
beforeEach(() => {
  jest.mocked(findCartByPaymentId).mockImplementation((paymentId) => jest.mocked(getCartByPaymentId)(paymentId));
});
jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/client/easycredit.client');
jest.mock('../../src/libs/logger');
jest.mock('../../src/utils/map.utils');
jest.mock('../../src/services/webshop.service');
jest.mock('../../src/services/paymentTypeRestriction.service');
jest.mock('../../src/utils/config.utils', () => ({
  getPaymentTypeConfig:
    jest.requireActual<typeof import('../../src/utils/config.utils')>('../../src/utils/config.utils')
      .getPaymentTypeConfig,
  readConfiguration: jest.fn(() => ({
    easyCredit: { webShopId: 'webShopId123', billPaymentEnabled: '1' },
    commerceTools: { projectKey: 'projectKey123', clientId: 'clientId123', clientSecret: 'clientSecret', region: 'eu' },
  })),
}));

type AnyFn = (...args: any[]) => any;
const mock = (fn: unknown) => fn as jest.Mock<AnyFn>;

const PAYMENT_ID = 'payment-1';
const TX_ID = 'tx-1';
const TECH_ID = 'tech-1';

type TestCart = {
  id: string;
  cartState: string;
  billingAddress: Record<string, unknown>;
  shippingAddress: Record<string, unknown>;
  totalPrice: { centAmount: number; currencyCode: string; fractionDigits: number };
  paymentInfo?: { payments: { id: string }[] };
};

// Stateful commercetools fake: the payment is rebuilt from these on every read.
let ctState: string;
let ctVersion: number;
let ctMethod: string;
let defaultMethod = 'INSTALLMENT_PAYMENT';
let txCents: number;
let ctTxFields: Record<string, unknown>;
let cart: TestCart;

const client = { getPayment: jest.fn<AnyFn>(), authorizePayment: jest.fn<AnyFn>() };

const buildPayment = () => ({
  id: PAYMENT_ID,
  version: ctVersion,
  paymentMethodInfo: { paymentInterface: 'easycredit', method: ctMethod },
  transactions: [
    {
      id: TX_ID,
      type: 'Authorization',
      state: ctState,
      interactionId: 'ec-tx-1',
      amount: { centAmount: txCents, currencyCode: 'EUR', fractionDigits: 2 },
      custom: { fields: { easyCreditTechnicalTransactionId: TECH_ID, ...ctTxFields } },
    },
  ],
});

const address = {
  firstName: 'Erika',
  lastName: 'Mustermann',
  streetName: 'Hauptstrasse',
  streetNumber: '1',
  city: 'Gescher',
  postalCode: '48712',
  country: 'DE',
};

// The address easyCredit returns for the transaction: mapAddress of `address`. The regular check does not read it.
const ecAddress = {
  address: 'Hauptstrasse 1',
  additionalAddressInformation: '',
  zip: '48712',
  city: 'Gescher',
  country: 'DE',
  firstName: 'Erika',
  lastName: 'Mustermann',
};

const buildCart = (cartState = 'Frozen', centAmount = 10000): TestCart => ({
  id: 'cart-1',
  cartState,
  billingAddress: { ...address },
  shippingAddress: { ...address },
  totalPrice: { centAmount, currencyCode: 'EUR', fractionDigits: 2 },
});

const ec = (status: string, orderValue = 100, paymentType = defaultMethod) => ({
  status,
  decision: { transactionId: 'ec-tx-1', orderValue, decisionOutcome: 'POSITIVE' },
  transaction: {
    financingTerm: 12,
    paymentType,
    orderDetails: {
      orderValue,
      orderId: PAYMENT_ID,
      invoiceAddress: { ...ecAddress },
      shippingAddress: { ...ecAddress },
    },
  },
});

const setup = (opts: { state?: string; method?: string; txCents?: number; cart?: TestCart } = {}) => {
  ctState = opts.state ?? 'Initial';
  ctVersion = 1;
  ctMethod = opts.method ?? defaultMethod;
  txCents = opts.txCents ?? 10000;
  ctTxFields = {};
  cart = opts.cart ?? buildCart();
};

// The sent mark is written before the POST; the state is written only after it.
const firstStateWriteOrder = () => {
  const index = mock(updatePayment).mock.calls.findIndex((c) => c[1][0].action === 'changeTransactionState');
  return mock(updatePayment).mock.invocationCallOrder[index];
};

const writes = () =>
  mock(updatePayment)
    .mock.calls.filter((c) => c[1][0].action === 'changeTransactionState')
    .map((c) => c[1][0].state);

// Runs the promise while advancing the fake clock, returns the rejection (or undefined).
const settle = async (promise: Promise<unknown>, ms = 60000) => {
  const result = promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  await jest.advanceTimersByTimeAsync(ms);
  return result;
};

beforeEach(() => {
  jest.useFakeTimers();
  mock(getPaymentById)
    .mockReset()
    .mockImplementation(async () => buildPayment());
  mock(updatePayment)
    .mockReset()
    .mockImplementation(async (_p, actions) => {
      const stateChange = actions.find((a: { action: string }) => a.action === 'changeTransactionState');
      if (stateChange) {
        ctState = stateChange.state;
      }
      for (const a of actions.filter((x: { action: string }) => x.action === 'setTransactionCustomField')) {
        ctTxFields = { ...ctTxFields, [a.name]: a.value };
      }
      ctVersion += 1;
      return buildPayment();
    });
  mock(getCartByPaymentId)
    .mockReset()
    .mockImplementation(async () => cart);
  mock(updateCart).mockReset().mockResolvedValue({});
  mock(getShippingAddress)
    .mockReset()
    .mockImplementation((c: any) => c.shippingAddress);
  mock(mapAddress).mockImplementation(
    jest.requireActual<typeof import('../../src/utils/map.utils')>('../../src/utils/map.utils').mapAddress,
  );
  mock(getShippingDestinations)
    .mockReset()
    .mockImplementation((c: any) => [c.shippingAddress]);
  mock(getPaymentTypeExclusion).mockReset().mockResolvedValue({ productTypeKeys: [], customLineItems: [] });
  mock(getPaymentTypesAvailability)
    .mockReset()
    .mockResolvedValue({
      INSTALLMENT_PAYMENT: { enabled: true, available: true, minAmount: 50, maxAmount: 5000 },
      BILL_PAYMENT: { enabled: true, available: true, minAmount: 50, maxAmount: 5000 },
    });
  mock(log.warn).mockClear();
  mock(log.error).mockClear();
  client.getPayment.mockReset();
  client.authorizePayment.mockReset().mockResolvedValue(true);
  mock(initEasyCreditClient).mockReset().mockReturnValue(client);
  setup();
});

afterEach(() => {
  jest.useRealTimers();
});

describe.each(['INSTALLMENT_PAYMENT', 'BILL_PAYMENT'])('payment type %s', (method) => {
  beforeEach(() => {
    defaultMethod = method;
    setup();
  });

  afterEach(() => {
    defaultMethod = 'INSTALLMENT_PAYMENT';
  });

  describe('handleAuthorizeECPayment', () => {
    describe('entry states', () => {
      it('is idempotent when the transaction is already Success', async () => {
        setup({ state: 'Success' });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

        expect(client.getPayment).not.toHaveBeenCalled();
        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(updatePayment).not.toHaveBeenCalled();
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('throws TransactionNotPreauthorized for a Failure transaction without calling easyCredit', async () => {
        setup({ state: 'Failure' });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
          httpErrorStatus: 400,
        });

        expect(client.getPayment).not.toHaveBeenCalled();
        expect(updatePayment).not.toHaveBeenCalled();
      });

      it.each(['OPEN', 'SOMETHING_NEW'])(
        'throws TransactionNotPreauthorized when easyCredit says %s',
        async (status) => {
          client.getPayment.mockResolvedValue(ec(status));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
            code: 'TransactionNotPreauthorized',
            httpErrorStatus: 400,
          });

          expect(client.authorizePayment).not.toHaveBeenCalled();
          expect(updatePayment).not.toHaveBeenCalled();
        },
      );

      it.each(['Initial', 'Pending'])(
        'finalizes to Success without POST when easyCredit is AUTHORIZED (%s)',
        async (state) => {
          setup({ state });
          client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

          await handleAuthorizeECPayment(PAYMENT_ID);

          expect(client.getPayment).toHaveBeenCalledWith(TECH_ID, expect.any(AbortSignal));
          expect(client.authorizePayment).not.toHaveBeenCalled();
          expect(writes()).toEqual(['Success']);
        },
      );

      it.each(['DECLINED', 'EXPIRED'])('fails the transaction, unfreezes the cart and throws on %s', async (status) => {
        client.getPayment.mockResolvedValue(ec(status));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
          httpErrorStatus: 400,
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
      });

      it('does not unfreeze a cart that is not frozen when failing', async () => {
        setup({ cart: buildCart('Active') });
        client.getPayment.mockResolvedValue(ec('DECLINED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
        });

        expect(writes()).toEqual(['Failure']);
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('lets the original error win when unfreezing the cart fails', async () => {
        mock(updateCart).mockRejectedValue(new Error('unfreeze failed'));
        client.getPayment.mockResolvedValue(ec('DECLINED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
          httpErrorStatus: 400,
        });

        expect(writes()).toEqual(['Failure']);
      });

      it('returns without a new POST and without polling when Pending and PREAUTHORIZED', async () => {
        setup({ state: 'Pending' });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

        expect(err).toBeUndefined();
        expect(client.getPayment).toHaveBeenCalledTimes(1);
        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(updatePayment).not.toHaveBeenCalled();
        expect(ctState).toBe('Pending');
      });
    });

    describe('initial authorization (Initial + PREAUTHORIZED)', () => {
      it('checks the amount, POSTs once, writes Pending and returns without polling', async () => {
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

        expect(err).toBeUndefined();
        expect(client.getPayment).toHaveBeenCalledTimes(1);
        expect(client.authorizePayment).toHaveBeenCalledTimes(1);
        expect(client.authorizePayment).toHaveBeenCalledWith(TECH_ID, PAYMENT_ID, expect.any(AbortSignal));
        expect(writes()).toEqual(['Pending']);
        expect(mock(client.authorizePayment).mock.invocationCallOrder[0]).toBeLessThan(firstStateWriteOrder());
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('checks the amount, POSTs once, writes Pending, then polls with waitForAuthorization', async () => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValue(ec('AUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toBeUndefined();
        expect(client.authorizePayment).toHaveBeenCalledTimes(1);
        expect(client.authorizePayment).toHaveBeenCalledWith(TECH_ID, PAYMENT_ID, expect.any(AbortSignal));
        expect(writes()).toEqual(['Pending', 'Success']);
        expect(mock(client.authorizePayment).mock.invocationCallOrder[0]).toBeLessThan(firstStateWriteOrder());
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('passes an abort signal with the remaining budget, computed at call time, to the POST', async () => {
        mock(getCartByPaymentId).mockImplementation(async () => {
          jest.setSystemTime(Date.now() + 1500); // time spent before the POST
          return cart;
        });
        const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
        try {
          client.getPayment.mockResolvedValueOnce(ec('PREAUTHORIZED')).mockResolvedValue(ec('AUTHORIZED'));

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

          expect(err).toBeUndefined();
          expect(client.getPayment.mock.calls[0][1]).toBeInstanceOf(AbortSignal);
          expect(client.authorizePayment.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
          expect(timeoutSpy.mock.calls[0]).toEqual([30000]);
          // The freeze and the amount check each read the cart.
          expect(timeoutSpy.mock.calls[1]).toEqual([30000 - 1500 * mock(getCartByPaymentId).mock.calls.length]);
        } finally {
          timeoutSpy.mockRestore();
        }
      });

      it('throws AuthorizationTimeout (504) without POSTing when the budget is used up before the POST', async () => {
        mock(getCartByPaymentId).mockImplementation(async () => {
          jest.setSystemTime(Date.now() + 30000);
          return cart;
        });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'AuthorizationTimeout',
          httpErrorStatus: 504,
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(updatePayment).not.toHaveBeenCalled();
        expect(updateCart).not.toHaveBeenCalled();
        expect(ctState).toBe('Initial');
      });

      it('does not write Success in the pre-POST amount check', async () => {
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await settle(handleAuthorizeECPayment(PAYMENT_ID));

        expect(writes()).toEqual(['Pending']);
      });

      it('propagates a POST error unchanged and leaves the transaction Initial', async () => {
        const postError = new Errorx({
          code: 'AuthorizationFailed',
          message: 'Authorization failed',
          httpErrorStatus: 502,
        });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));
        client.authorizePayment.mockRejectedValue(postError);

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toBe(postError);

        expect(writes()).toEqual([]);
        expect(ctTxFields.easyCreditAuthorizationSent).toBe(true);
        expect(updateCart).not.toHaveBeenCalled();
        expect(ctState).toBe('Initial');
      });

      describe('a concurrent actor changes the transaction between the POST and the Pending write', () => {
        const sentButDiscardedLogs = () =>
          mock(log.error).mock.calls.filter(
            (c) => typeof c[0] === 'string' && c[0].startsWith('EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED'),
          );

        it('stops at once and logs when the attempt was discarded (Failure) while the request was sent', async () => {
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));
          client.authorizePayment.mockImplementation(async () => {
            ctState = 'Failure'; // stale-attempt discard or a switch that failed the attempt
            return true;
          });

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

          expect(err).toMatchObject({ code: 'TransactionNotAuthorized', httpErrorStatus: 400 });
          expect(client.getPayment).toHaveBeenCalledTimes(1); // the first lookup only, no polling after the POST
          expect(writes()).toEqual([]);
          expect(ctState).toBe('Failure');
          expect(sentButDiscardedLogs()).toHaveLength(1);
          expect(sentButDiscardedLogs()[0][1]).toEqual(
            expect.objectContaining({
              paymentId: PAYMENT_ID,
              technicalTransactionId: TECH_ID,
              currentState: 'Failure',
            }),
          );
          expect(divergenceLogs()).toHaveLength(0);
        });

        it('treats a concurrent Pending write as success and keeps polling with waitForAuthorization', async () => {
          client.getPayment.mockResolvedValueOnce(ec('PREAUTHORIZED')).mockResolvedValue(ec('AUTHORIZED'));
          client.authorizePayment.mockImplementation(async () => {
            ctState = 'Pending'; // a concurrent authorize already wrote Pending
            return true;
          });

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

          expect(err).toBeUndefined();
          expect(writes()).toEqual(['Success']);
          expect(sentButDiscardedLogs()).toHaveLength(0);
        });

        it('does not log the discard on the normal path', async () => {
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

          expect(err).toBeUndefined();
          expect(writes()).toEqual(['Pending']);
          expect(sentButDiscardedLogs()).toHaveLength(0);
        });
      });

      it.each([
        ['EC value differs from cart and transaction', 10000, 10000, 'Frozen', 99.99],
        ['cart total differs', 10001, 10000, 'Frozen', 100],
        ['transaction amount differs', 10000, 9999, 'Frozen', 100],
      ])('fails with AmountMismatch and never POSTs when %s', async (_name, cartCents, tCents, cartState, ecValue) => {
        setup({ txCents: tCents, cart: buildCart(cartState, cartCents) });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', ecValue));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'AmountMismatch',
          httpErrorStatus: 400,
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
      });

      it('fails with AmountMismatch when a concurrent unfreeze leaves the cart Active after the freeze', async () => {
        setup({ cart: buildCart('Active') });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
      });
    });

    describe('cart freeze at authorization', () => {
      // The fake applies the freeze and unfreeze to the cart the next read returns.
      const applyCartState = () =>
        mock(updateCart).mockImplementation(async (_c, actions: { action: string }[]) => {
          for (const { action } of actions) {
            if (action === 'freezeCart') {
              cart = { ...cart, cartState: 'Frozen' };
            }
            if (action === 'unfreezeCart') {
              cart = { ...cart, cartState: 'Active' };
            }
          }
          return cart;
        });
      const cartActions = () => mock(updateCart).mock.calls.map((c) => c[1].map((a: { action: string }) => a.action));

      it('freezes an Active cart before the checks and sends the authorization request', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

        expect(err).toBeUndefined();
        expect(cartActions()).toEqual([['freezeCart']]);
        expect(mock(updateCart).mock.invocationCallOrder[0]).toBeLessThan(
          mock(client.authorizePayment).mock.invocationCallOrder[0],
        );
        expect(writes()).toEqual(['Pending']);
        expect(cart.cartState).toBe('Frozen');
      });

      it('fails a cart changed after the easyCredit page and unfreezes it', async () => {
        setup({ cart: buildCart('Active', 12000) });
        applyCartState();
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(cartActions()).toEqual([['freezeCart'], ['unfreezeCart']]);
        expect(cart.cartState).toBe('Active');
      });

      it('fails a cart whose address changed after the approval and unfreezes it once', async () => {
        setup({ cart: buildCart('Active') });
        ctTxFields = { easyCreditAddressHash: cartAddressHash(cart as never) };
        cart.billingAddress.streetName = 'Nebenstrasse';
        applyCartState();
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'AddressChangedAfterApproval',
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(cartActions()).toEqual([['freezeCart'], ['unfreezeCart']]);
        expect(cart.cartState).toBe('Active');
      });

      it('fails a cart whose items were swapped at the same total and unfreezes it', async () => {
        const swapped = {
          ...buildCart('Active'),
          lineItems: [
            {
              variant: { sku: 'C' },
              quantity: 1,
              price: { value: { centAmount: 10000, currencyCode: 'EUR', fractionDigits: 2 } },
            },
          ],
        };
        setup({ cart: swapped });
        applyCartState();
        const response = ec('PREAUTHORIZED');
        client.getPayment.mockResolvedValue({
          ...response,
          transaction: {
            ...response.transaction,
            orderDetails: {
              ...response.transaction.orderDetails,
              shoppingCartInformation: [
                { productName: 'A', quantity: 1, price: 100, articleNumber: [{ numberType: 'GTIN', number: 'A' }] },
              ],
            },
          },
        });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'AmountMismatch',
          httpErrorStatus: 400,
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(cartActions()).toEqual([['freezeCart'], ['unfreezeCart']]);
        expect(cart.cartState).toBe('Active');
      });

      it('fails a cart that gained an item the payment type excludes and unfreezes it', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        mock(getPaymentTypeExclusion).mockResolvedValue({ productTypeKeys: ['voucher'], customLineItems: [] });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          errors: [
            { code: method === 'BILL_PAYMENT' ? 'BillPaymentExcludedItems' : 'InstallmentPaymentExcludedItems' },
          ],
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
        expect(cart.cartState).toBe('Active');
      });

      it('keeps the attempt and unfreezes the cart on a retryable error before the request', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        mock(getPaymentTypesAvailability).mockRejectedValue(
          new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual([]);
        expect(cartActions()).toEqual([['freezeCart'], ['unfreezeCart']]);
      });

      it('keeps the freeze on a retryable error while another easyCredit attempt on the cart is Pending', async () => {
        setup({ cart: { ...buildCart('Active'), paymentInfo: { payments: [{ id: PAYMENT_ID }, { id: 'other' }] } } });
        applyCartState();
        mock(getPaymentById).mockImplementation(async (id: string) => {
          const payment = buildPayment();
          return id === 'other'
            ? { ...payment, id, transactions: [{ ...payment.transactions[0], state: 'Pending' }] }
            : payment;
        });
        mock(getPaymentTypesAvailability).mockRejectedValue(
          new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

        expect(cartActions()).toEqual([['freezeCart']]);
      });

      it('returns the original error when the unfreeze after a retryable error fails', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        mock(updateCart)
          .mockImplementationOnce(async () => {
            cart = { ...cart, cartState: 'Frozen' };
            return cart;
          })
          .mockRejectedValueOnce(
            new Errorx({ code: 'ConcurrentModification', message: 'conflict', httpErrorStatus: 409 }),
          );
        mock(getPaymentTypesAvailability).mockRejectedValue(
          new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

        expect(log.warn).toHaveBeenCalledWith('Could not unfreeze the cart of the open attempt', expect.anything());
      });

      it('marks the transaction before it freezes an Active cart', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await settle(handleAuthorizeECPayment(PAYMENT_ID));

        const markIndex = mock(updatePayment).mock.calls.findIndex((c) =>
          c[1].some(
            (a: { action: string; name?: string; value?: unknown }) =>
              a.action === 'setTransactionCustomField' && a.name === 'easyCreditCartFrozen' && a.value === true,
          ),
        );
        expect(markIndex).toBeGreaterThanOrEqual(0);
        expect(mock(updatePayment).mock.invocationCallOrder[markIndex]).toBeLessThan(
          mock(updateCart).mock.invocationCallOrder[0],
        );
        expect(ctTxFields.easyCreditCartFrozen).toBe(true);
      });

      it('unfreezes a cart an earlier call of the same attempt froze on a retryable error', async () => {
        applyCartState();
        ctTxFields = { easyCreditCartFrozen: true };
        mock(getPaymentTypesAvailability).mockRejectedValue(
          new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

        expect(cartActions()).toEqual([['unfreezeCart']]);
        expect(cart.cartState).toBe('Active');
      });

      it('keeps the freeze of a cart it did not freeze on a retryable error', async () => {
        applyCartState();
        mock(getPaymentTypesAvailability).mockRejectedValue(
          new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

        expect(writes()).toEqual([]);
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('keeps the cart frozen when the authorization request fails, as easyCredit may have received it', async () => {
        setup({ cart: buildCart('Active') });
        applyCartState();
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));
        client.authorizePayment.mockRejectedValue(
          new Errorx({ code: 'GatewayTimeout', message: 'timeout', httpErrorStatus: 504 }),
        );

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 504 });

        expect(cartActions()).toEqual([['freezeCart']]);
        expect(cart.cartState).toBe('Frozen');
        expect(ctTxFields.easyCreditAuthorizationSent).toBe(true);
      });

      it('unfreezes the cart when a cancel failed the attempt between the state read and the freeze', async () => {
        setup({ cart: buildCart('Active') });
        mock(updateCart).mockImplementation(async (_c, actions: { action: string }[]) => {
          for (const { action } of actions) {
            if (action === 'freezeCart') {
              cart = { ...cart, cartState: 'Frozen' };
              ctState = 'Failure'; // the cancel webhook lands right after the freeze
            }
            if (action === 'unfreezeCart') {
              cart = { ...cart, cartState: 'Active' };
            }
          }
          return cart;
        });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(cartActions()).toEqual([['freezeCart'], ['unfreezeCart']]);
        expect(cart.cartState).toBe('Active');
      });

      describe('concurrent authorize on the same attempt', () => {
        const unavailable = () =>
          mock(getPaymentTypesAvailability).mockRejectedValue(
            new Errorx({ code: 'EasyCreditUnavailable', message: 'down', httpErrorStatus: 503 }),
          );
        const isFieldWrite = (actions: { action: string; name?: string }[], name: string) =>
          actions.some((a) => a.action === 'setTransactionCustomField' && a.name === name);
        // Rejects the first write of the field with 409 and runs the concurrent change in that moment.
        const conflictOnFirstWrite = (name: string, concurrent: () => void = () => undefined) => {
          const original = mock(updatePayment).getMockImplementation() as AnyFn;
          let conflicted = false;
          mock(updatePayment).mockImplementation(async (p: unknown, actions: { action: string; name?: string }[]) => {
            if (!conflicted && isFieldWrite(actions, name)) {
              conflicted = true;
              concurrent();
              ctVersion += 1;
              throw new Errorx({ code: 'ConcurrentModification', message: 'version', httpErrorStatus: 409 });
            }
            return original(p, actions);
          });
        };
        const fieldWrites = (name: string) =>
          mock(updatePayment)
            .mock.calls.flatMap((c) => c[1])
            .filter(
              (a: { action: string; name?: string }) => a.action === 'setTransactionCustomField' && a.name === name,
            )
            .map((a: { value?: unknown }) => a.value);

        it('skips the unfreeze while the authorization request of a concurrent call is out', async () => {
          applyCartState();
          ctTxFields = { easyCreditCartFrozen: true, easyCreditAuthorizationSent: true };
          unavailable();
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

          expect(updateCart).not.toHaveBeenCalled();
          expect(cart.cartState).toBe('Frozen');
        });

        it('keeps the freeze when a concurrent call marked the request first', async () => {
          applyCartState();
          ctTxFields = { easyCreditCartFrozen: true };
          unavailable();
          conflictOnFirstWrite('easyCreditCartFrozen', () => {
            ctTxFields = { ...ctTxFields, easyCreditAuthorizationSent: true };
          });
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

          expect(updateCart).not.toHaveBeenCalled();
          expect(cart.cartState).toBe('Frozen');
        });

        it('sends no request when a concurrent release cleared the freeze first', async () => {
          setup({ cart: buildCart('Active') });
          applyCartState();
          conflictOnFirstWrite('easyCreditAuthorizationSent', () => {
            ctTxFields = { ...ctTxFields, easyCreditCartFrozen: false };
          });
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
            code: 'AuthorizationTimeout',
            httpErrorStatus: 504,
          });

          expect(client.authorizePayment).not.toHaveBeenCalled();
          expect(writes()).toEqual([]);
          expect(ctState).toBe('Initial');
        });

        it('retries the sent mark once on an unrelated version conflict', async () => {
          setup({ cart: buildCart('Active') });
          applyCartState();
          conflictOnFirstWrite('easyCreditAuthorizationSent');
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

          expect(err).toBeUndefined();
          expect(client.authorizePayment).toHaveBeenCalledTimes(1);
          expect(ctTxFields.easyCreditAuthorizationSent).toBe(true);
          expect(writes()).toEqual(['Pending']);
        });

        it('restores the freeze mark when the unfreeze fails', async () => {
          ctTxFields = { easyCreditCartFrozen: true };
          unavailable();
          mock(updateCart).mockRejectedValue(new Errorx({ code: 'General', message: 'down', httpErrorStatus: 500 }));
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

          expect(fieldWrites('easyCreditCartFrozen')).toEqual([false, true]);
          expect(ctTxFields.easyCreditCartFrozen).toBe(true);
        });

        it('removes the freeze mark once the release unfroze the cart', async () => {
          applyCartState();
          ctTxFields = { easyCreditCartFrozen: true };
          unavailable();
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

          expect(cart.cartState).toBe('Active');
          expect(fieldWrites('easyCreditCartFrozen')).toEqual([false, undefined]);
          expect(ctTxFields.easyCreditCartFrozen).toBeUndefined();
        });

        it('answers with a retryable timeout while a concurrent call releases the freeze', async () => {
          applyCartState();
          ctTxFields = { easyCreditCartFrozen: false };
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
            code: 'AuthorizationTimeout',
            httpErrorStatus: 504,
          });

          expect(client.authorizePayment).not.toHaveBeenCalled();
          expect(updateCart).not.toHaveBeenCalled();
          expect(writes()).toEqual([]);
        });

        it('sends no request when a cancel failed the attempt after the checks', async () => {
          setup({ cart: buildCart('Active') });
          applyCartState();
          conflictOnFirstWrite('easyCreditAuthorizationSent', () => {
            ctState = 'Failure';
          });
          client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

          await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
            code: 'TransactionNotPreauthorized',
          });

          expect(client.authorizePayment).not.toHaveBeenCalled();
          expect(fieldWrites('easyCreditAuthorizationSent')).toEqual([true]);
        });
      });

      it('fails a cart commercetools cannot freeze for a missing shipping address', async () => {
        setup({ cart: { ...buildCart('Active'), shippingAddress: undefined as never } });
        mock(updateCart)
          .mockRejectedValueOnce(new Errorx({ code: 'InvalidOperation', message: 'no address', httpErrorStatus: 400 }))
          .mockResolvedValue({});
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          errors: expect.arrayContaining([expect.objectContaining({ code: 'InvalidShippingAddress' })]),
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Failure']);
      });

      it('returns the commercetools error and keeps the attempt when the freeze conflicts', async () => {
        setup({ cart: buildCart('Active') });
        mock(updateCart).mockRejectedValueOnce(
          new Errorx({ code: 'ConcurrentModification', message: 'conflict', httpErrorStatus: 409 }),
        );
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 409 });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual([]);
      });
    });

    describe('amount check', () => {
      it('matches 19.99 EUR against 1999 cents (floating point rounding)', async () => {
        setup({ state: 'Pending', txCents: 1999, cart: buildCart('Frozen', 1999) });
        client.getPayment.mockResolvedValue(ec('AUTHORIZED', 19.99));

        await handleAuthorizeECPayment(PAYMENT_ID);

        expect(writes()).toEqual(['Success']);
      });

      it('rejects 19.98 EUR against 1999 cents', async () => {
        setup({ state: 'Pending', txCents: 1999, cart: buildCart('Frozen', 1999) });
        client.getPayment.mockResolvedValue(ec('AUTHORIZED', 19.98));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

        expect(writes()).toEqual(['Failure']);
      });

      it('prefers transaction.orderDetails.orderValue over decision.orderValue', async () => {
        setup({ state: 'Pending' });
        const response = ec('AUTHORIZED', 100);
        response.decision.orderValue = 1;
        client.getPayment.mockResolvedValue(response);

        await handleAuthorizeECPayment(PAYMENT_ID);

        expect(writes()).toEqual(['Success']);
      });

      it('falls back to decision.orderValue when transaction.orderDetails is missing', async () => {
        setup({ state: 'Pending' });
        client.getPayment.mockResolvedValue({
          status: 'AUTHORIZED',
          decision: { transactionId: 'ec-tx-1', orderValue: 100, decisionOutcome: 'POSITIVE' },
        });

        await handleAuthorizeECPayment(PAYMENT_ID);

        expect(writes()).toEqual(['Success']);
      });

      it('fails with AmountMismatch when no order value can be determined', async () => {
        setup({ state: 'Pending' });
        client.getPayment.mockResolvedValue({ status: 'AUTHORIZED' });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'AmountMismatch',
          httpErrorStatus: 400,
        });

        expect(writes()).toEqual(['Failure']);
        expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
      });

      it('fails with AmountMismatch when the cart is not Frozen at AUTHORIZED time and skips unfreeze', async () => {
        setup({ state: 'Pending', cart: buildCart('Active') });
        client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

        expect(writes()).toEqual(['Failure']);
        expect(updateCart).not.toHaveBeenCalled();
      });

      it('fails with AmountMismatch when only the transaction amount differs', async () => {
        setup({ state: 'Pending', txCents: 9999 });
        client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

        expect(writes()).toEqual(['Failure']);
      });

      it('fails the transaction when the amount only diverges at AUTHORIZED time during polling', async () => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValue(ec('AUTHORIZED', 90));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toMatchObject({ code: 'AmountMismatch', httpErrorStatus: 400 });
        expect(writes()).toEqual(['Pending', 'Failure']);
        expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
      });
    });

    describe('polling (waitForAuthorization)', () => {
      beforeEach(() => setup({ state: 'Pending' }));

      it('resumes polling without a new POST when Pending and PREAUTHORIZED', async () => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValue(ec('AUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toBeUndefined();
        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual(['Success']);
      });

      it('succeeds when AUTHORIZED shows up on the 3rd getPayment call', async () => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('AUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toBeUndefined();
        expect(client.getPayment).toHaveBeenCalledTimes(3);
        expect(writes()).toEqual(['Success']);
      });

      it.each(['DECLINED', 'EXPIRED'])('fails the transaction and throws when polling sees %s', async (status) => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockResolvedValue(ec(status));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toMatchObject({ code: 'TransactionNotPreauthorized', httpErrorStatus: 400 });
        expect(writes()).toEqual(['Failure']);
        expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
      });

      it('survives transient getPayment errors and still succeeds', async () => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockRejectedValueOnce(new Error('network down'))
          .mockRejectedValueOnce(new Errorx({ code: 'Boom', message: 'upstream 503', httpErrorStatus: 503 }))
          .mockResolvedValue(ec('AUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toBeUndefined();
        expect(writes()).toEqual(['Success']);
      });

      it.each([
        ['a TypeError', new TypeError('fetch failed')],
        ['an AbortError', new DOMException('aborted', 'AbortError')],
        ['a TimeoutError', new DOMException('timed out', 'TimeoutError')],
        ['HTTP 500', new Errorx({ code: 'E', message: 'e', httpErrorStatus: 500 })],
        ['HTTP 502', new Errorx({ code: 'E', message: 'e', httpErrorStatus: 502 })],
        ['HTTP 408', new Errorx({ code: 'E', message: 'e', httpErrorStatus: 408 })],
        ['HTTP 429', new Errorx({ code: 'E', message: 'e', httpErrorStatus: 429 })],
      ])('retries a transient poll failure (%s)', async (_name, failure) => {
        client.getPayment
          .mockResolvedValueOnce(ec('PREAUTHORIZED'))
          .mockRejectedValueOnce(failure)
          .mockResolvedValue(ec('AUTHORIZED'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toBeUndefined();
        expect(client.getPayment).toHaveBeenCalledTimes(3);
        expect(writes()).toEqual(['Success']);
      });

      it.each([400, 401, 403, 404, 409])(
        'rethrows a permanent HTTP %s from a poll immediately, without waiting for the timeout',
        async (httpErrorStatus) => {
          const permanent = new Errorx({ code: 'Permanent', message: 'nope', httpErrorStatus });
          client.getPayment.mockResolvedValueOnce(ec('PREAUTHORIZED')).mockRejectedValue(permanent);

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true), 5000);

          expect(err).toBe(permanent);
          expect(client.getPayment).toHaveBeenCalledTimes(2);
          expect(updatePayment).not.toHaveBeenCalled();
          expect(updateCart).not.toHaveBeenCalled();
          expect(ctState).toBe('Pending');
        },
      );

      it('passes an abort signal with a decreasing remaining time to each poll', async () => {
        const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
        try {
          client.getPayment
            .mockResolvedValueOnce(ec('PREAUTHORIZED'))
            .mockResolvedValueOnce(ec('PREAUTHORIZED'))
            .mockResolvedValueOnce(ec('PREAUTHORIZED'))
            .mockResolvedValueOnce(ec('AUTHORIZED'));

          const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

          expect(err).toBeUndefined();
          expect(client.getPayment.mock.calls[0]).toEqual([TECH_ID, expect.any(AbortSignal)]);
          expect(client.getPayment.mock.calls[1][1]).toBeInstanceOf(AbortSignal);
          expect(client.getPayment.mock.calls[2][1]).toBeInstanceOf(AbortSignal);
          expect(timeoutSpy.mock.calls).toEqual([[30000], [30000], [28000], [26000]]);
        } finally {
          timeoutSpy.mockRestore();
        }
      });

      it('throws AuthorizationTimeout (504) after 30s and writes no state after Pending', async () => {
        setup({ state: 'Initial' });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));
        const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
        try {
          const start = Date.now();
          let settled = false;
          const result = handleAuthorizeECPayment(PAYMENT_ID, true).then(
            () => undefined,
            (e: unknown) => {
              settled = true;
              return e;
            },
          );

          await jest.advanceTimersByTimeAsync(29000);
          expect(settled).toBe(false);
          await jest.advanceTimersByTimeAsync(2000);
          const err = await result;

          expect(err).toMatchObject({ code: 'AuthorizationTimeout', httpErrorStatus: 504 });
          expect(Date.now() - start).toBeGreaterThanOrEqual(30000);
          expect(writes()).toEqual(['Pending']);
          expect(ctState).toBe('Pending');
          expect(updateCart).not.toHaveBeenCalled();
          const lastRemaining = timeoutSpy.mock.calls.at(-1)?.[0] as number;
          expect(lastRemaining).toBeGreaterThan(0);
          expect(lastRemaining).toBeLessThanOrEqual(2000);
        } finally {
          timeoutSpy.mockRestore();
        }
      });

      it('times out with 504 when every poll errors, leaving the transaction Pending', async () => {
        client.getPayment.mockResolvedValueOnce(ec('PREAUTHORIZED')).mockRejectedValue(new Error('network down'));

        const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

        expect(err).toMatchObject({ code: 'AuthorizationTimeout', httpErrorStatus: 504 });
        expect(updatePayment).not.toHaveBeenCalled();
        expect(ctState).toBe('Pending');
      });
    });

    describe('setTransactionState', () => {
      beforeEach(() => {
        setup({ state: 'Pending' });
        client.getPayment.mockResolvedValue(ec('AUTHORIZED'));
      });

      it('skips the write when the transaction is already in the target state', async () => {
        mock(getCartByPaymentId).mockImplementation(async () => {
          ctState = 'Success'; // a concurrent writer finishes between the handler read and the write
          return cart;
        });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

        expect(updatePayment).not.toHaveBeenCalled();
      });

      it('re-reads and retries once on a 409 version conflict', async () => {
        mock(updatePayment).mockImplementationOnce(async () => {
          ctVersion = 5;
          throw new Errorx({ code: 'ConcurrentModification', message: 'conflict', httpErrorStatus: 409 });
        });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

        expect(updatePayment).toHaveBeenCalledTimes(2);
        expect(mock(updatePayment).mock.calls[1][0].version).toBe(5);
        expect(mock(updatePayment).mock.calls[1][1]).toEqual([
          { action: 'changeTransactionState', transactionId: TX_ID, state: 'Success' },
        ]);
        expect(ctState).toBe('Success');
      });

      it('does not retry when the 409 re-read shows the target state already set', async () => {
        mock(updatePayment).mockImplementationOnce(async () => {
          ctState = 'Success';
          throw new Errorx({ code: 'ConcurrentModification', message: 'conflict', httpErrorStatus: 409 });
        });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

        expect(updatePayment).toHaveBeenCalledTimes(1);
      });

      it('propagates a second 409', async () => {
        mock(updatePayment).mockImplementation(async () => {
          throw new Errorx({ code: 'ConcurrentModification', message: 'conflict', httpErrorStatus: 409 });
        });

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 409 });

        expect(updatePayment).toHaveBeenCalledTimes(2);
      });

      it('propagates non-409 errors without retrying', async () => {
        mock(updatePayment).mockRejectedValue(
          new Errorx({ code: 'General', message: 'ct down', httpErrorStatus: 500 }),
        );

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 500 });

        expect(updatePayment).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('address check before the authorization request (regular payments)', () => {
    let ecWith: ReturnType<typeof ec>;

    // Same change on both sides, so the bill rules (billing equals shipping) still hold.
    const setCart = (fields: Record<string, unknown>) => {
      Object.assign(cart.billingAddress, fields);
      Object.assign(cart.shippingAddress, fields);
    };
    // Create stores the hash of the addresses it sends to easyCredit.
    const storeHashAtCreate = () => {
      ctTxFields = { ...ctTxFields, easyCreditAddressHash: cartAddressHash(cart as never) };
    };

    const expectSent = async () => {
      client.getPayment.mockResolvedValue(ecWith);
      const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));
      expect(err).toBeUndefined();
      expect(client.authorizePayment).toHaveBeenCalledTimes(1);
      expect(writes()).toEqual(['Pending']);
    };

    const expectRefused = async () => {
      client.getPayment.mockResolvedValue(ecWith);
      const error = await handleAuthorizeECPayment(PAYMENT_ID).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'AddressChangedAfterApproval', httpErrorStatus: 400 });
      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Failure']);
      expect(updateCart).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining([{ action: 'unfreezeCart' }]));
    };

    const expectChanged = (changed: string[]) =>
      expect(log.warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ cartId: 'cart-1', paymentId: PAYMENT_ID, changed }),
      );

    beforeEach(() => {
      ecWith = ec('PREAUTHORIZED');
      storeHashAtCreate();
    });

    it('sends the authorization request when the addresses are unchanged', async () => {
      await expectSent();
    });

    it('refuses a billing-only change', async () => {
      cart.billingAddress.streetName = 'Nebenstrasse';

      await expectRefused();
      expectChanged(['billing']);
    });

    it('refuses a shipping-only change', async () => {
      cart.shippingAddress.postalCode = '48153';

      await expectRefused();
      expectChanged(['shipping']);
    });

    it('refuses a name-only change', async () => {
      setCart({ firstName: 'Erik' });

      await expectRefused();
      expectChanged(['billing', 'shipping']);
    });

    it('refuses a cart without billing address', async () => {
      delete (cart as Partial<TestCart>).billingAddress;

      await expectRefused();
      expectChanged(['billing']);
    });

    it('does not compare with the address easyCredit holds, which easyCredit may have corrected', async () => {
      Object.assign(ecWith.transaction.orderDetails.invoiceAddress, { zip: '90471' });
      Object.assign(ecWith.transaction.orderDetails.shippingAddress, { zip: '90471' });

      await expectSent();
    });

    it('does not check a transaction created without the hash', async () => {
      delete ctTxFields.easyCreditAddressHash;
      setCart({ streetName: 'Nebenstrasse' });

      await expectSent();
    });

    it('matches case and whitespace changes', async () => {
      setCart({ city: '  GESCHER ', streetName: 'hauptstrasse' });

      await expectSent();
    });

    it('matches a street split differently into name and number', async () => {
      setCart({ streetName: 'Hauptstr. 5a', streetNumber: undefined });
      storeHashAtCreate();
      setCart({ streetName: 'Hauptstr.', streetNumber: '5a' });

      await expectSent();
    });

    it('matches a city in another Unicode form', async () => {
      setCart({ city: 'M\u00fcnster' }); // composed
      storeHashAtCreate();
      setCart({ city: 'Mu\u0308nster' }); // decomposed

      await expectSent();
    });

    it('logs no address values', async () => {
      cart.billingAddress.streetName = 'Nebenstrasse';

      await expectRefused();

      const logged = JSON.stringify(mock(log.warn).mock.calls);
      expect(logged).not.toContain('Nebenstrasse');
      expect(logged).not.toContain('Hauptstrasse');
      expect(logged).not.toContain('Erika');
    });

    it('still refuses when failing the transaction errors', async () => {
      cart.billingAddress.streetName = 'Nebenstrasse';
      const write = mock(updatePayment).getMockImplementation() as AnyFn;
      let failed = false;
      mock(updatePayment).mockImplementation(async (paymentId, actions) => {
        if (!failed && actions.some((a: { action: string }) => a.action === 'changeTransactionState')) {
          failed = true;
          throw new Error('ct down');
        }
        return write(paymentId, actions);
      });
      client.getPayment.mockResolvedValue(ecWith);

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        code: 'AddressChangedAfterApproval',
      });

      expect(failed).toBe(true);
      expect(client.authorizePayment).not.toHaveBeenCalled();
    });

    it('compares the first shipping of a Multiple cart', async () => {
      (cart as TestCart & { shippingMode: string }).shippingMode = 'Multiple';
      mock(getShippingAddress).mockImplementation(() => ({ ...address, postalCode: '48153' }));

      await expectRefused();
      expectChanged(['shipping']);
    });

    if (method === 'BILL_PAYMENT') {
      it('reports the address change before the bill rules', async () => {
        cart.billingAddress.streetName = 'Nebenstrasse';

        await expectRefused();
      });
    }
  });

  describe('handleAuthorizePayment (easyCredit callback)', () => {
    it('is a no-op when the transaction is already Success', async () => {
      setup({ state: 'Success' });

      await expect(handleAuthorizePayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(client.getPayment).not.toHaveBeenCalled();
      expect(updatePayment).not.toHaveBeenCalled();
    });

    it.each(['Initial', 'Pending'])('sets Success when easyCredit is AUTHORIZED (%s)', async (state) => {
      setup({ state });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await handleAuthorizePayment(PAYMENT_ID);

      expect(client.getPayment).toHaveBeenCalledWith(TECH_ID);
      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Success']);
    });

    it('fails with AmountMismatch, fails the transaction and unfreezes the cart on a cart change', async () => {
      setup({ state: 'Pending', cart: buildCart('Frozen', 12000) });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
        code: 'AmountMismatch',
        httpErrorStatus: 400,
      });

      expect(writes()).toEqual(['Failure']);
      expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
    });

    it('sets Success when the shop already ordered the cart after the 204', async () => {
      setup({ state: 'Pending', cart: buildCart('Ordered') });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await handleAuthorizePayment(PAYMENT_ID);

      expect(writes()).toEqual(['Success']);
      expect(updateCart).not.toHaveBeenCalled();
    });

    it('fails with AmountMismatch when the ordered cart total differs', async () => {
      setup({ state: 'Pending', cart: buildCart('Ordered', 12000) });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

      expect(writes()).toEqual(['Failure']);
      expect(updateCart).not.toHaveBeenCalled();
    });

    it('sets Success when the cart is gone and transaction and easyCredit amounts agree', async () => {
      setup({ state: 'Pending' });
      mock(getCartByPaymentId).mockRejectedValue(
        new Errorx({ code: 'CartNotFound', message: 'Cart not found.', httpErrorStatus: 404 }),
      );
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await handleAuthorizePayment(PAYMENT_ID);

      expect(writes()).toEqual(['Success']);
    });

    it('fails with AmountMismatch when the cart is gone and the easyCredit amount differs', async () => {
      setup({ state: 'Pending' });
      mock(getCartByPaymentId).mockRejectedValue(
        new Errorx({ code: 'CartNotFound', message: 'Cart not found.', httpErrorStatus: 404 }),
      );
      client.getPayment.mockResolvedValue(ec('AUTHORIZED', 90));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

      expect(writes()).toEqual(['Failure']);
    });

    it('keeps the transaction Pending when the cart lookup fails for another reason', async () => {
      setup({ state: 'Pending' });
      mock(getCartByPaymentId).mockRejectedValue(
        new Errorx({ code: 'ServiceUnavailable', message: 'down', httpErrorStatus: 503 }),
      );
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ httpErrorStatus: 503 });

      expect(updatePayment).not.toHaveBeenCalled();
    });

    it.each(['DECLINED', 'EXPIRED'])('fails the transaction, unfreezes the cart and throws on %s', async (status) => {
      setup({ state: 'Pending' });
      client.getPayment.mockResolvedValue(ec(status));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
        code: 'TransactionNotAuthorized',
        httpErrorStatus: 400,
      });

      expect(writes()).toEqual(['Failure']);
      expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
    });

    it.each(['PREAUTHORIZED', 'OPEN'])('throws TransactionNotAuthorized without writes on %s', async (status) => {
      setup({ state: 'Pending' });
      client.getPayment.mockResolvedValue(ec(status));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
        code: 'TransactionNotAuthorized',
        httpErrorStatus: 400,
      });

      expect(updatePayment).not.toHaveBeenCalled();
      expect(updateCart).not.toHaveBeenCalled();
    });

    it('throws TransactionNotAuthorized without writes when the transaction is Failure', async () => {
      setup({ state: 'Failure' });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
        code: 'TransactionNotAuthorized',
        httpErrorStatus: 400,
      });

      expect(updatePayment).not.toHaveBeenCalled();
      expect(updateCart).not.toHaveBeenCalled();
    });
  });
});

describe('cart amount changes after init without a payment switch', () => {
  afterEach(() => {
    defaultMethod = 'INSTALLMENT_PAYMENT';
  });

  it.each([
    [
      'a bill cart that grew from 4,900 to 5,100 EUR after init is not authorized',
      'BILL_PAYMENT',
      490000,
      510000,
      4900,
    ],
    [
      'an installment cart that shrank below 200 EUR after init is not authorized',
      'INSTALLMENT_PAYMENT',
      25000,
      15000,
      250,
    ],
  ])('%s', async (_name, method, initCents, cartCents, ecValue) => {
    defaultMethod = method;
    setup({ txCents: initCents, cart: buildCart('Frozen', cartCents) });
    client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', ecValue));

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
      code: 'AmountMismatch',
      httpErrorStatus: 400,
    });

    expect(client.authorizePayment).not.toHaveBeenCalled();
    expect(writes()).toEqual(['Failure']);
    expect(updateCart).toHaveBeenCalledWith(cart, [{ action: 'unfreezeCart' }]);
  });
});

const divergenceLogs = () =>
  mock(log.error).mock.calls.filter(
    (c) => typeof c[0] === 'string' && c[0].startsWith('EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS'),
  );

const expectDivergenceLogged = () => {
  expect(divergenceLogs()).toHaveLength(1);
  expect(divergenceLogs()[0][1]).toEqual(
    expect.objectContaining({
      paymentId: PAYMENT_ID,
      technicalTransactionId: TECH_ID,
      reason: expect.any(String),
    }),
  );
};

describe('easyCredit AUTHORIZED but commercetools not Success (divergence log)', () => {
  beforeEach(() => {
    mock(log.error).mockClear();
  });

  it.each([
    ['cart no longer Frozen', buildCart('Active'), 10000, 100],
    ['cart total changed', buildCart('Frozen', 12000), 10000, 100],
    ['transaction amount differs', buildCart(), 9999, 100],
    ['easyCredit amount differs', buildCart(), 10000, 90],
  ])('logs the divergence when the authorize flow fails with AmountMismatch (%s)', async (_n, c, tCents, ecValue) => {
    setup({ state: 'Pending', cart: c, txCents: tCents });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED', ecValue));

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

    expectDivergenceLogged();
    // the log carries the private detail, not the public message
    expect((divergenceLogs()[0][1] as { reason: string }).reason).toMatch(/^AmountMismatch: cart /);
  });

  it('logs the divergence when the amount diverges at AUTHORIZED time during polling', async () => {
    client.getPayment
      .mockResolvedValueOnce(ec('PREAUTHORIZED'))
      .mockResolvedValueOnce(ec('PREAUTHORIZED'))
      .mockResolvedValue(ec('AUTHORIZED', 90));

    const err = await settle(handleAuthorizeECPayment(PAYMENT_ID, true));

    expect(err).toMatchObject({ code: 'AmountMismatch' });
    expectDivergenceLogged();
  });

  it('logs the divergence when the callback fails with AmountMismatch', async () => {
    setup({ state: 'Pending', cart: buildCart('Active') });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

    expectDivergenceLogged();
  });

  it('does not log it for the pre-POST amount check (easyCredit is only PREAUTHORIZED)', async () => {
    setup({ cart: buildCart('Active') });
    client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

    expect(divergenceLogs()).toHaveLength(0);
  });

  it('does not log it on a successful authorization', async () => {
    setup({ state: 'Pending' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

    await handleAuthorizeECPayment(PAYMENT_ID);

    expect(divergenceLogs()).toHaveLength(0);
  });

  it('does not log it when easyCredit DECLINED the payment', async () => {
    setup({ state: 'Pending' });
    client.getPayment.mockResolvedValue(ec('DECLINED'));

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotPreauthorized' });

    expect(divergenceLogs()).toHaveLength(0);
  });

  it('logs it in the callback when the transaction is Failure and easyCredit is AUTHORIZED, still throwing 400', async () => {
    setup({ state: 'Failure' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
      code: 'TransactionNotAuthorized',
      httpErrorStatus: 400,
    });

    expectDivergenceLogged();
    expect(updatePayment).not.toHaveBeenCalled();
    expect(updateCart).not.toHaveBeenCalled();
  });

  it.each(['PREAUTHORIZED', 'DECLINED'])(
    'does not log it in the callback when the transaction is Failure and easyCredit is %s',
    async (status) => {
      setup({ state: 'Failure' });
      client.getPayment.mockResolvedValue(ec(status));

      await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotAuthorized' });

      expect(divergenceLogs()).toHaveLength(0);
      expect(updatePayment).not.toHaveBeenCalled();
    },
  );

  it('still throws TransactionNotAuthorized when the easyCredit lookup fails on a Failure transaction', async () => {
    setup({ state: 'Failure' });
    client.getPayment.mockRejectedValue(new Error('network down'));

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
      code: 'TransactionNotAuthorized',
      httpErrorStatus: 400,
    });

    expect(updatePayment).not.toHaveBeenCalled();
  });
});

describe('handleGetPayment with a legacy payment', () => {
  it("treats paymentMethodInfo.method 'easycredit' as INSTALLMENT_PAYMENT", async () => {
    setup({ method: 'easycredit' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

    const result = await handleGetPayment(PAYMENT_ID);

    expect(client.getPayment).toHaveBeenCalledWith(TECH_ID);
    expect(result.paymentType).toBe('INSTALLMENT_PAYMENT');
    expect(result.amount).toBe(100);
  });

  it('keeps BILL_PAYMENT for a bill payment', async () => {
    setup({ method: 'BILL_PAYMENT' });
    const bill = ec('AUTHORIZED');
    client.getPayment.mockResolvedValue({ ...bill, transaction: { ...bill.transaction, paymentType: 'BILL_PAYMENT' } });

    const result = await handleGetPayment(PAYMENT_ID);

    expect(result.paymentType).toBe('BILL_PAYMENT');
  });
});

describe('R2: first easyCredit lookup in handleAuthorizeECPayment', () => {
  const abortLike = (name: string) => new DOMException('The operation was aborted', name);

  it.each([
    ['Initial', 'TimeoutError'],
    ['Initial', 'AbortError'],
    ['Pending', 'TimeoutError'],
    ['Pending', 'AbortError'],
  ])('maps a %s first-lookup %s to AuthorizationTimeout 504 without writes or POST', async (state, name) => {
    setup({ state });
    client.getPayment.mockRejectedValue(abortLike(name));

    const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

    expect(err).toBeInstanceOf(Errorx);
    expect(err).toMatchObject({ code: 'AuthorizationTimeout', httpErrorStatus: 504 });
    expect(client.authorizePayment).not.toHaveBeenCalled();
    expect(updatePayment).not.toHaveBeenCalled();
    expect(updateCart).not.toHaveBeenCalled();
    expect(ctState).toBe(state);
  });

  it('lets a non-abort error from the first lookup propagate unchanged', async () => {
    const boom = new Error('boom');
    client.getPayment.mockRejectedValue(boom);

    const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

    expect(err).toBe(boom);
    expect(client.authorizePayment).not.toHaveBeenCalled();
    expect(updatePayment).not.toHaveBeenCalled();
  });
});

describe('R2: callback divergence lookup on a Failure transaction', () => {
  it('passes a 5000 ms abort signal to the best-effort easyCredit lookup', async () => {
    setup({ state: 'Failure' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));
    const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotAuthorized' });

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(client.getPayment).toHaveBeenCalledWith(TECH_ID, expect.any(AbortSignal));
    timeoutSpy.mockRestore();
  });

  it('still throws TransactionNotAuthorized 400 when the lookup is aborted', async () => {
    setup({ state: 'Failure' });
    client.getPayment.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({
      code: 'TransactionNotAuthorized',
      httpErrorStatus: 400,
    });
    expect(updatePayment).not.toHaveBeenCalled();
  });
});

describe('R2: divergence log when the amount check itself errors while easyCredit is AUTHORIZED', () => {
  beforeEach(() => {
    mock(log.error).mockClear();
  });

  const expectLoggedOnceWithReason = (reason: string) => {
    expect(divergenceLogs()).toHaveLength(1);
    expect(divergenceLogs()[0][1]).toEqual(
      expect.objectContaining({ paymentId: PAYMENT_ID, technicalTransactionId: TECH_ID }),
    );
    expect((divergenceLogs()[0][1] as { reason: string }).reason).toContain(reason);
  };

  it('logs once and rethrows the original error when the cart lookup rejects (authorize flow)', async () => {
    setup({ state: 'Pending' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));
    const boom = new Error('cart lookup failed');
    mock(getCartByPaymentId).mockRejectedValue(boom);

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toBe(boom);

    expectLoggedOnceWithReason('cart lookup failed');
  });

  it('logs once and rethrows the original error when the cart lookup rejects (callback)', async () => {
    setup({ state: 'Pending' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));
    const boom = new Error('cart lookup failed');
    mock(getCartByPaymentId).mockRejectedValue(boom);

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toBe(boom);

    expectLoggedOnceWithReason('cart lookup failed');
  });

  it('logs once when the payment re-read rejects during the amount check', async () => {
    setup({ state: 'Pending' });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));
    const boom = new Error('payment read failed');
    mock(getPaymentById)
      .mockResolvedValueOnce(buildPayment() as never)
      .mockRejectedValueOnce(boom);

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toBe(boom);

    expectLoggedOnceWithReason('payment read failed');
  });

  it('does not log it when the pre-POST amount check errors (easyCredit only PREAUTHORIZED)', async () => {
    client.getPayment.mockResolvedValue(ec('PREAUTHORIZED'));
    mock(getCartByPaymentId).mockRejectedValue(new Error('cart lookup failed'));

    await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toThrow('cart lookup failed');

    expect(divergenceLogs()).toHaveLength(0);
  });

  it('logs exactly once for an AmountMismatch (no double log)', async () => {
    setup({ state: 'Pending', cart: buildCart('Active') });
    client.getPayment.mockResolvedValue(ec('AUTHORIZED'));

    await expect(handleAuthorizePayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'AmountMismatch' });

    expect(divergenceLogs()).toHaveLength(1);
  });
});

describe('payment type sync before authorizing', () => {
  const BILL = 'BILL_PAYMENT';
  const INSTALLMENT = 'INSTALLMENT_PAYMENT';
  const methodWriteIndex = () =>
    mock(updatePayment).mock.calls.findIndex((c) => c[1][0].action === 'setMethodInfoMethod');
  const rejectMethodWrite = () =>
    mock(updatePayment).mockImplementation(async (_p, actions) => {
      if (actions[0].action === 'setMethodInfoMethod') {
        throw new Error('ct down');
      }
      ctState = actions[0].state ?? ctState;
      ctVersion += 1;
      return buildPayment();
    });

  describe('handleAuthorizeECPayment', () => {
    it('records a switched type before authorizing', async () => {
      setup({ method: BILL });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, INSTALLMENT));

      const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

      expect(err).toBeUndefined();
      // Installment keeps the legacy method value.
      expect(mock(updatePayment).mock.calls[methodWriteIndex()][1][0]).toEqual({
        action: 'setMethodInfoMethod',
        method: 'easycredit',
      });
      expect(mock(updatePayment).mock.invocationCallOrder[methodWriteIndex()]).toBeLessThan(
        mock(client.authorizePayment).mock.invocationCallOrder[0],
      );
      expect(writes()).toEqual(['Pending']);
    });

    it('authorizes after switching from installment to a valid bill payment', async () => {
      setup({ method: INSTALLMENT });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));

      const err = await settle(handleAuthorizeECPayment(PAYMENT_ID));

      expect(err).toBeUndefined();
      expect(mock(updatePayment).mock.calls[methodWriteIndex()][1][0]).toEqual({
        action: 'setMethodInfoMethod',
        method: BILL,
      });
      expect(client.authorizePayment).toHaveBeenCalledTimes(1);
      expect(mock(updatePayment).mock.invocationCallOrder[methodWriteIndex()]).toBeLessThan(
        mock(client.authorizePayment).mock.invocationCallOrder[0],
      );
      expect(writes()).toEqual(['Pending']);
    });

    it('sends no authorization request when the switched type fails validation', async () => {
      setup({ method: INSTALLMENT, cart: { ...buildCart(), billingAddress: { ...address, company: 'ACME GmbH' } } });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: [expect.objectContaining({ code: 'CorporateCustomerNotAllowed' })],
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(methodWriteIndex()).toBe(-1);
      expect(writes()).toEqual(['Failure']);
      expect(ctState).toBe('Failure');
    });

    it('leaves the cart frozen when the switched type fails validation on a transaction that is already Failure', async () => {
      setup({ method: INSTALLMENT, cart: { ...buildCart(), billingAddress: { ...address, company: 'ACME GmbH' } } });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));
      mock(getCartByPaymentId).mockImplementation(async () => {
        ctState = 'Failure'; // a concurrent create discarded this attempt and froze the cart for a newer one
        return cart;
      });
      // The discard also removed this payment from the cart.
      mock(findCartByPaymentId).mockResolvedValue(undefined);

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: [expect.objectContaining({ code: 'CorporateCustomerNotAllowed' })],
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
      expect(updateCart).not.toHaveBeenCalled();
    });

    it('syncs the type before the amount check: the validation error of the switched type wins over AmountMismatch', async () => {
      // Stored installment, easyCredit says bill, the cart total drifted and the bill rules fail.
      setup({
        method: INSTALLMENT,
        cart: { ...buildCart('Frozen', 15000), billingAddress: { ...address, company: 'ACME GmbH' } },
      });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: [expect.objectContaining({ code: 'CorporateCustomerNotAllowed' })],
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Failure']);
    });

    it('records the type when easyCredit is already AUTHORIZED and still finalizes', async () => {
      setup({ state: 'Pending', method: INSTALLMENT });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED', 100, BILL));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(mock(updatePayment).mock.calls[methodWriteIndex()][1][0]).toEqual({
        action: 'setMethodInfoMethod',
        method: BILL,
      });
      expect(writes()).toEqual(['Success']);
      expect(client.authorizePayment).not.toHaveBeenCalled();
    });

    it('logs a failing record write for an AUTHORIZED payment and still finalizes', async () => {
      setup({ state: 'Pending', method: INSTALLMENT });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED', 100, BILL));
      rejectMethodWrite();

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(log.warn).toHaveBeenCalled();
      expect(writes()).toEqual(['Success']);
    });

    it('keeps the stored type for an AUTHORIZED bill payment without a type, logs an error and still finalizes', async () => {
      setup({ state: 'Pending', method: BILL });
      const authorized = ec('AUTHORIZED');
      client.getPayment.mockResolvedValue({
        ...authorized,
        transaction: { orderDetails: authorized.transaction.orderDetails },
      });

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(log.error).toHaveBeenCalledWith(
        'easyCredit sent no payment type for a bill payment',
        expect.objectContaining({ paymentId: PAYMENT_ID }),
      );
      expect(log.warn).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Success']);
    });

    it('throws PaymentTypeUnknown for a PREAUTHORIZED bill payment without sending a request', async () => {
      setup({ method: BILL });
      const preauthorized = ec('PREAUTHORIZED');
      client.getPayment.mockResolvedValue({
        ...preauthorized,
        transaction: { orderDetails: preauthorized.transaction.orderDetails },
      });

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'PaymentTypeUnknown' });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(updatePayment).not.toHaveBeenCalled();
    });
  });

  describe('handleAuthorizePayment (callback)', () => {
    it('finalizes first, then records the switched type best effort', async () => {
      setup({ state: 'Pending', method: INSTALLMENT });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED', 100, BILL));

      await expect(handleAuthorizePayment(PAYMENT_ID)).resolves.toBeUndefined();

      const calls = mock(updatePayment).mock.calls;
      const successIndex = calls.findIndex((c) => c[1][0].state === 'Success');
      expect(successIndex).toBeGreaterThanOrEqual(0);
      expect(methodWriteIndex()).toBeGreaterThan(successIndex);
    });

    it('keeps the outcome and logs no divergence when the record write fails', async () => {
      setup({ state: 'Pending', method: INSTALLMENT });
      client.getPayment.mockResolvedValue(ec('AUTHORIZED', 100, BILL));
      rejectMethodWrite();

      await expect(handleAuthorizePayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(writes()).toEqual(['Success']);
      expect(log.warn).toHaveBeenCalled();
      expect(divergenceLogs()).toHaveLength(0);
    });

    it('keeps the outcome and logs no divergence for an unknown bill type', async () => {
      setup({ state: 'Pending', method: BILL });
      const authorized = ec('AUTHORIZED');
      client.getPayment.mockResolvedValue({
        ...authorized,
        transaction: { orderDetails: authorized.transaction.orderDetails },
      });

      await expect(handleAuthorizePayment(PAYMENT_ID)).resolves.toBeUndefined();

      expect(writes()).toEqual(['Success']);
      expect(divergenceLogs()).toHaveLength(0);
    });
  });

  describe('cart rules re-checked on authorize (the cart stays editable until the authorization)', () => {
    const billCart = (overrides: Partial<TestCart> & Record<string, unknown>): TestCart => ({
      ...buildCart(),
      ...overrides,
    });

    it.each([
      [
        'billing differs from shipping',
        { shippingAddress: { ...address, streetName: 'Anders' } },
        'AddressesUnmatched',
      ],
      [
        'a company name on the billing address',
        { billingAddress: { ...address, company: 'ACME GmbH' } },
        'CorporateCustomerNotAllowed',
      ],
    ])('fails the transaction and sends no request when %s after init', async (_name, overrides, code) => {
      setup({ method: BILL, cart: billCart(overrides) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: expect.arrayContaining([expect.objectContaining({ code })]),
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Failure']);
      expect(updateCart).toHaveBeenCalledWith(expect.anything(), [{ action: 'unfreezeCart' }]);
    });

    it('fails an installment transaction and sends no request when a company is added after init', async () => {
      setup({ method: INSTALLMENT, cart: billCart({ billingAddress: { ...address, company: 'ACME GmbH' } }) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, INSTALLMENT));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: [expect.objectContaining({ code: 'CorporateCustomerNotAllowed' })],
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Failure']);
      expect(updateCart).toHaveBeenCalledWith(expect.anything(), [{ action: 'unfreezeCart' }]);
    });

    it('leaves a transaction that moved to Pending (request in flight) untouched, even when the bill rules break', async () => {
      setup({ method: BILL, cart: billCart({ billingAddress: { ...address, company: 'ACME GmbH' } }) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));
      mock(getCartByPaymentId).mockImplementation(async () => {
        ctState = 'Pending'; // a concurrent authorize wrote Pending after this call read Initial
        return cart;
      });

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotPreauthorized' });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
      expect(ctState).toBe('Pending');
      expect(updateCart).not.toHaveBeenCalled();
    });

    it('leaves the cart frozen on a transaction that is already Failure, even when the bill rules break', async () => {
      setup({ method: BILL, cart: billCart({ billingAddress: { ...address, company: 'ACME GmbH' } }) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));
      mock(getCartByPaymentId).mockImplementation(async () => {
        ctState = 'Failure'; // a concurrent create discarded this attempt and froze the cart for a newer one
        return cart;
      });
      // The discard also removed this payment from the cart.
      mock(findCartByPaymentId).mockResolvedValue(undefined);

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotPreauthorized' });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
      expect(updateCart).not.toHaveBeenCalled();
    });

    it.each(['Pending', 'Failure'])(
      'leaves a transaction that moved to %s untouched, even when the amount mismatches before the request',
      async (movedTo) => {
        setup({ method: BILL, txCents: 10000, cart: buildCart('Frozen', 15000) });
        client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));
        mock(getCartByPaymentId).mockImplementation(async () => {
          ctState = movedTo; // a concurrent flow moved the transaction after this call read Initial
          return cart;
        });
        // A concurrent discard also removed the payment from the cart.
        mock(findCartByPaymentId).mockResolvedValue(undefined);

        await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
          code: 'TransactionNotPreauthorized',
        });

        expect(client.authorizePayment).not.toHaveBeenCalled();
        expect(writes()).toEqual([]);
        expect(ctState).toBe(movedTo);
        expect(updateCart).not.toHaveBeenCalled();
      },
    );

    it('sends no authorization request when a cancel failed the transaction before the cart was unfrozen', async () => {
      setup({ method: BILL, cart: billCart({}) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));
      mock(getCartByPaymentId).mockImplementation(async () => {
        ctState = 'Failure'; // the cancel wrote Failure; the cart is still frozen and the totals still match
        return cart;
      });

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({ code: 'TransactionNotPreauthorized' });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
    });

    it('fails an installment payment too when the addresses differ after init', async () => {
      setup({ method: INSTALLMENT, cart: billCart({ shippingAddress: { ...address, streetName: 'Anders' } }) });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, INSTALLMENT));

      await expect(handleAuthorizeECPayment(PAYMENT_ID)).rejects.toMatchObject({
        errors: expect.arrayContaining([expect.objectContaining({ code: 'AddressesUnmatched' })]),
      });

      expect(client.authorizePayment).not.toHaveBeenCalled();
      expect(writes()).toEqual(['Failure']);
    });

    it('reads the cart for the freeze and once more for the checks before the authorization request', async () => {
      setup({ method: BILL });
      client.getPayment.mockResolvedValue(ec('PREAUTHORIZED', 100, BILL));

      await settle(handleAuthorizeECPayment(PAYMENT_ID));

      expect(client.authorizePayment).toHaveBeenCalledTimes(1);
      expect(getCartByPaymentId).toHaveBeenCalledTimes(2);
    });
  });
});
