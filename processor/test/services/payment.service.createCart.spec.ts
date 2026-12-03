import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Cart, Errorx, MultiErrorx } from '@commercetools/connect-payments-sdk';
import { handleCreatePayment } from '../../src/services/payment.service';
import * as webshopService from '../../src/services/webshop.service';
import { getCartById, updateCart } from '../../src/commercetools/cart.commercetools';
import { createPayment, updatePayment } from '../../src/commercetools/payment.commercetools';
import { getCustomObjectByKey } from '../../src/commercetools/customObject.commercetools';
import { resetPaymentTypeRestrictionCache } from '../../src/services/paymentTypeRestriction.service';
import { initEasyCreditClient } from '../../src/client/easycredit.client';
import { ECTransactionPaymentType } from '../../src/types/payment.types';

// Runs the real service, webshop service, validators and config; only the external APIs are mocked.
// What a shop sends in the regular create body; the connector passes it on unchanged.
const shopRelationship = { customerStatus: 'NEW_CUSTOMER' as const, customerSince: '2024-01-01', numberOfOrders: 0 };

jest.mock('../../src/commercetools/cart.commercetools');
jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/client/easycredit.client');
jest.mock('../../src/commercetools/customObject.commercetools');
jest.mock('../../src/commercetools/productType.commercetools');

const address = {
  country: 'DE',
  firstName: 'Max',
  lastName: 'Mustermann',
  streetName: 'Hauptstr.',
  city: 'Berlin',
  postalCode: '10115',
};

const webshopInfo = {
  availability: true,
  installmentPaymentActive: true,
  minInstallmentValue: 200,
  maxInstallmentValue: 10000,
  billPaymentActive: true,
  minBillingValue: 50,
  maxBillingValue: 5000,
};

const BILL = ECTransactionPaymentType.ECTransactionBillPayment;
const INSTALLMENT = ECTransactionPaymentType.ECTransactionInstallmentPayment;

const redirectLinks = {
  urlSuccess: 'https://example.com',
  urlCancellation: 'https://example.com',
  urlDenial: 'https://example.com',
};

const buildCart = (cartState: string, cents: number, currencyCode = 'EUR') =>
  ({
    id: 'cart123',
    cartState,
    freezeStrategy: cartState === 'Frozen' ? 'HardFreeze' : undefined,
    billingAddress: address,
    shippingAddress: address,
    shipping: [],
    lineItems: [],
    customLineItems: [],
    itemShippingAddresses: [],
    totalPrice: { currencyCode, centAmount: cents, fractionDigits: 2 },
  }) as unknown as Cart;

const getErrorCodes = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => new Error('Expected the payment creation to be rejected, but it resolved'),
    (e: unknown) => e,
  );
  if (error instanceof MultiErrorx) {
    return error.errors.map(({ code, httpErrorStatus }) => ({ code, httpErrorStatus }));
  }
  if (error instanceof Errorx) {
    return [{ code: error.code, httpErrorStatus: error.httpErrorStatus }];
  }
  throw error;
};

describe('handleCreatePayment leaves the cart editable', () => {
  let availabilitySpy: jest.SpiedFunction<typeof webshopService.getPaymentTypesAvailability>;
  let createECPaymentMock: jest.Mock;

  const mockFlow = (cart: Cart) => {
    jest.mocked(getCartById).mockResolvedValue(cart);
    jest.mocked(updateCart).mockImplementation(async () => cart);
    jest.mocked(createPayment).mockResolvedValue({ id: 'payment123' } as Awaited<ReturnType<typeof createPayment>>);
    jest.mocked(updatePayment).mockResolvedValue({ id: 'payment123' } as Awaited<ReturnType<typeof updatePayment>>);
    jest
      .mocked(getCustomObjectByKey)
      .mockResolvedValue({ value: 'https://connector.example.com' } as Awaited<
        ReturnType<typeof getCustomObjectByKey>
      >);
  };

  const cartActions = () => jest.mocked(updateCart).mock.calls.flatMap(([, a]) => a.map(({ action }) => action));

  beforeEach(() => {
    jest.clearAllMocks();
    webshopService.resetWebshopInfoCache();
    resetPaymentTypeRestrictionCache();
    createECPaymentMock = jest.fn(async () => ({
      technicalTransactionId: 'tech123',
      transactionId: 'tx123',
      redirectUrl: 'https://easycredit.example.com',
      transactionInformation: { status: 'OPEN', decision: { decisionOutcome: 'POSITIVE', decisionOutcomeText: '' } },
    }));
    jest.mocked(initEasyCreditClient).mockReturnValue({
      getWebshopInfo: jest.fn<() => Promise<unknown>>().mockResolvedValue(webshopInfo),
      createPayment: createECPaymentMock,
    } as unknown as ReturnType<typeof initEasyCreditClient>);
    availabilitySpy = jest.spyOn(webshopService, 'getPaymentTypesAvailability');
  });

  it.each([INSTALLMENT, BILL])('only attaches the %s payment to an Active cart and validates it once', async (type) => {
    mockFlow(buildCart('Active', 50000));

    await handleCreatePayment('cart123', redirectLinks, shopRelationship, type);

    expect(cartActions()).toEqual(['addPayment']);
    expect(availabilitySpy).toHaveBeenCalledTimes(1);
    expect(createPayment).toHaveBeenCalledTimes(1);
    expect(createECPaymentMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a cart the shop froze as it is', async () => {
    const shopFrozen = { ...buildCart('Frozen', 500000), freezeStrategy: 'SoftFreeze' } as Cart;
    mockFlow(shopFrozen);

    await handleCreatePayment('cart123', redirectLinks, shopRelationship, BILL);

    expect(cartActions()).toEqual(['addPayment']);
    expect(availabilitySpy).toHaveBeenCalledTimes(1);
    expect(createECPaymentMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a cart above the bill maximum without touching it', async () => {
    mockFlow(buildCart('Active', 510000));

    await expect(getErrorCodes(handleCreatePayment('cart123', redirectLinks, shopRelationship, BILL))).resolves.toEqual(
      [{ code: 'InvalidAmount', httpErrorStatus: 400 }],
    );

    expect(updateCart).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled();
  });
});
