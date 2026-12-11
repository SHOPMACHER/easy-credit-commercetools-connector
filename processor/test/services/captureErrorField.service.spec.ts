import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { recordLateCaptureFailure } from '../../src/services/captureErrorField.service';
import { getPaymentById, updatePayment } from '../../src/commercetools/payment.commercetools';
import { getOrderByPaymentId, updateOrder } from '../../src/commercetools/order.commercetools';
import { isShipmentStateCaptureEnabled } from '../../src/utils/config.utils';
import { log } from '../../src/libs/logger';

jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/commercetools/order.commercetools');
jest.mock('../../src/libs/logger');
jest.mock('../../src/utils/config.utils', () => ({
  ...jest.requireActual<typeof import('../../src/utils/config.utils')>('../../src/utils/config.utils'),
  isShipmentStateCaptureEnabled: jest.fn(),
}));

type AnyFn = (...args: any[]) => any;
const mock = (fn: unknown) => fn as jest.Mock<AnyFn>;

const PAYMENT_ID = 'payment-1';
const bookingFailed = new Errorx({
  code: 'CaptureBookingFailed',
  message: 'easyCredit failed the capture.',
  httpErrorStatus: 400,
  fields: { reason: 'An undefined error occurred.' },
});
const conflict = new Errorx({ code: 'ConcurrentModification', message: 'Version mismatch', httpErrorStatus: 409 });
const payment = { id: PAYMENT_ID, version: 4, paymentMethodInfo: { paymentInterface: 'easycredit' } };
const order = (paymentState?: string) => ({ id: 'order-1', version: 7, ...(paymentState && { paymentState }) });
const failedAction = [{ action: 'changePaymentState', paymentState: 'Failed' }];

describe('recordLateCaptureFailure', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mock(getPaymentById).mockResolvedValue(payment);
    mock(updatePayment).mockImplementation(async (p) => p);
    mock(getOrderByPaymentId).mockResolvedValue(order());
    mock(updateOrder).mockImplementation(async (o) => o);
    mock(isShipmentStateCaptureEnabled).mockReturnValue(true);
  });

  it('should write the error field and set the order paymentState to Failed', async () => {
    await recordLateCaptureFailure(PAYMENT_ID, bookingFailed);

    expect(updatePayment).toHaveBeenCalledWith(payment, [
      expect.objectContaining({
        fields: {
          easyCreditCaptureError:
            'CaptureBookingFailed (400): easyCredit failed the capture. Reason: An undefined error occurred.',
        },
      }),
    ]);
    expect(getOrderByPaymentId).toHaveBeenCalledWith(PAYMENT_ID);
    expect(updateOrder).toHaveBeenCalledWith(order(), failedAction);
  });

  it('should leave the order alone with the API capture trigger', async () => {
    mock(isShipmentStateCaptureEnabled).mockReturnValue(false);

    await recordLateCaptureFailure(PAYMENT_ID, bookingFailed);

    expect(updatePayment).toHaveBeenCalled();
    expect(getOrderByPaymentId).not.toHaveBeenCalled();
  });

  it.each([
    ['without an order', undefined],
    ['when the order is already Failed', order('Failed')],
  ])('should not update the order %s', async (_, found) => {
    mock(getOrderByPaymentId).mockResolvedValue(found);

    await recordLateCaptureFailure(PAYMENT_ID, bookingFailed);

    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('should retry the order update once on a version conflict', async () => {
    mock(updateOrder)
      .mockRejectedValueOnce(conflict)
      .mockImplementation(async (o) => o);

    await recordLateCaptureFailure(PAYMENT_ID, bookingFailed);

    expect(getOrderByPaymentId).toHaveBeenCalledTimes(2);
    expect(updateOrder).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a second version conflict', [conflict, conflict]],
    ['another error', [new Error('ct down')]],
  ])('should only warn after %s', async (_, errors) => {
    errors.forEach((error) => mock(updateOrder).mockRejectedValueOnce(error));

    await expect(recordLateCaptureFailure(PAYMENT_ID, bookingFailed)).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledWith('Could not set the order paymentState to Failed', expect.anything());
  });

  it('should still set the order when the error field cannot be written', async () => {
    mock(updatePayment).mockRejectedValue(new Error('ct down'));

    await recordLateCaptureFailure(PAYMENT_ID, bookingFailed);

    expect(updateOrder).toHaveBeenCalledWith(order(), failedAction);
  });
});
