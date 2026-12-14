import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { captureAndRecordError } from '../../src/services/captureError.service';
import { handleCapturePayment } from '../../src/services/payment.service';
import { getPaymentById, updatePayment } from '../../src/commercetools/payment.commercetools';
import { log } from '../../src/libs/logger';
import { ConnectorError } from '../../src/libs/fastify/connector-error';
import { ErrorCode } from '../../src/utils/constant.utils';
import { describeCaptureError } from '../../src/utils/captureError.utils';

jest.mock('../../src/services/payment.service');
jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/libs/logger');

type AnyFn = (...args: any[]) => any;
const mock = (fn: unknown) => fn as jest.Mock<AnyFn>;

const PAYMENT_ID = 'payment-1';
const captureError = new Errorx({
  code: 'TransactionIsNotAuthorized',
  message: 'Not authorized',
  httpErrorStatus: 400,
});
const conflict = new Errorx({ code: 'ConcurrentModification', message: 'Version mismatch', httpErrorStatus: 409 });

const charge = (state: string) => ({ id: 'charge-1', type: 'Charge', state });
const payment = (custom?: object, transactions: object[] = [charge('Pending')]) => ({
  id: PAYMENT_ID,
  version: 4,
  paymentMethodInfo: { paymentInterface: 'easycredit' },
  transactions,
  ...(custom && { custom }),
});
const ourCustom = (fields: object = {}) => ({ type: { typeId: 'type', id: 'type-1' }, fields });

describe('captureAndRecordError', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    delete process.env.PAYMENT_CUSTOM_TYPE_KEY;
    mock(updatePayment).mockImplementation(async (p) => p);
  });

  describe('when the capture fails', () => {
    beforeEach(() => {
      mock(handleCapturePayment).mockRejectedValue(captureError);
    });

    it('should set the payment custom type with the error on a payment without custom fields', async () => {
      mock(getPaymentById).mockResolvedValue(payment());

      await expect(captureAndRecordError(PAYMENT_ID, 'TRACK-1')).rejects.toBe(captureError);

      expect(handleCapturePayment).toHaveBeenCalledWith(PAYMENT_ID, 'TRACK-1');
      expect(updatePayment).toHaveBeenCalledWith(payment(), [
        {
          action: 'setCustomType',
          type: { typeId: 'type', key: 'easy-credit-payment' },
          fields: { easyCreditCaptureError: 'TransactionIsNotAuthorized (400): Not authorized' },
        },
      ]);
    });

    it('should set the field on a payment that has a custom type', async () => {
      mock(getPaymentById).mockResolvedValue(payment(ourCustom()));

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(captureError);

      expect(updatePayment).toHaveBeenCalledWith(payment(ourCustom()), [
        {
          action: 'setCustomField',
          name: 'easyCreditCaptureError',
          value: 'TransactionIsNotAuthorized (400): Not authorized',
        },
      ]);
    });

    it('should only warn when the custom type of the payment has no such field', async () => {
      mock(getPaymentById).mockResolvedValue(payment(ourCustom()));
      mock(updatePayment).mockRejectedValue(
        new Errorx({ code: 'InvalidOperation', message: 'unknown field', httpErrorStatus: 400 }),
      );

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(captureError);

      expect(updatePayment).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalled();
    });

    it('should retry the field write once on a version conflict', async () => {
      mock(getPaymentById).mockResolvedValue(payment(ourCustom()));
      mock(updatePayment)
        .mockRejectedValueOnce(conflict)
        .mockImplementation(async (p) => p);

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(captureError);

      expect(getPaymentById).toHaveBeenCalledTimes(2);
      expect(updatePayment).toHaveBeenCalledTimes(2);
    });

    it('should keep the capture error when the payment cannot be read', async () => {
      mock(getPaymentById).mockRejectedValue(new Error('ct down'));

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(captureError);

      expect(log.warn).toHaveBeenCalled();
    });

    it('should not touch a payment of another payment method', async () => {
      mock(getPaymentById).mockResolvedValue({ ...payment(), paymentMethodInfo: { paymentInterface: 'paypal' } });

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(captureError);

      expect(updatePayment).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the easyCredit reason of a failed booking',
        new Errorx({
          code: 'CaptureBookingFailed',
          message: 'easyCredit failed the capture.',
          httpErrorStatus: 400,
          fields: { reason: 'Transaction expired' },
        }),
        'CaptureBookingFailed (400): easyCredit failed the capture. Reason: Transaction expired',
      ],
      [
        'a message that repeats the code only once',
        new Errorx({ code: 'Booking not allowed', message: 'Booking not allowed', httpErrorStatus: 409 }),
        'Booking not allowed (409)',
      ],
      [
        'the status of an unknown outcome',
        new Errorx({ code: 'CaptureFailed', message: 'Capture failed', httpErrorStatus: 504 }),
        'CaptureFailed (504): Capture failed',
      ],
      [
        'the messages of easyCredit violations',
        new Errorx({
          code: 'NOT_FOUND',
          message: 'NOT_FOUND',
          httpErrorStatus: 404,
          fields: [
            { field: 'transaction id', message: 'transaction with id abc not found' },
            { field: 'other', message: 'second violation' },
          ] as unknown as Record<string, unknown>,
        }),
        'NOT_FOUND (404) Reason: transaction with id abc not found; second violation',
      ],
      [
        'easyCredit violations without a message',
        new Errorx({
          code: 'Bad Request',
          message: 'Bad Request',
          httpErrorStatus: 400,
          fields: [{ field: 'trackingNumber' }, null] as unknown as Record<string, unknown>,
        }),
        'Bad Request (400)',
      ],
    ])('should record %s', async (_, error, expected) => {
      mock(handleCapturePayment).mockRejectedValue(error);
      mock(getPaymentById).mockResolvedValue(payment(ourCustom()));

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toBe(error);

      expect(updatePayment).toHaveBeenCalledWith(payment(ourCustom()), [
        { action: 'setCustomField', name: 'easyCreditCaptureError', value: expected },
      ]);
    });

    it('should record a plain error by its message', async () => {
      mock(handleCapturePayment).mockRejectedValue(new Error('socket hang up'));
      mock(getPaymentById).mockResolvedValue(payment(ourCustom()));

      await expect(captureAndRecordError(PAYMENT_ID)).rejects.toThrow('socket hang up');

      expect(updatePayment).toHaveBeenCalledWith(payment(ourCustom()), [
        { action: 'setCustomField', name: 'easyCreditCaptureError', value: 'socket hang up' },
      ]);
    });
  });

  describe('when the capture succeeds', () => {
    beforeEach(() => {
      mock(handleCapturePayment).mockResolvedValue(undefined);
    });

    it('should clear an error from an earlier attempt', async () => {
      const failedBefore = payment(ourCustom({ easyCreditCaptureError: 'old' }));
      mock(getPaymentById).mockResolvedValue(failedBefore);

      await captureAndRecordError(PAYMENT_ID);

      expect(updatePayment).toHaveBeenCalledWith(failedBefore, [
        { action: 'setCustomField', name: 'easyCreditCaptureError', value: undefined },
      ]);
    });

    it.each([
      ['without custom fields', payment()],
      ['without an error', payment(ourCustom())],
    ])('should not update a payment %s', async (_, current) => {
      mock(getPaymentById).mockResolvedValue(current);

      await captureAndRecordError(PAYMENT_ID);

      expect(updatePayment).not.toHaveBeenCalled();
    });

    it('should keep an error that a failed booking wrote right after the capture', async () => {
      mock(getPaymentById).mockResolvedValue(
        payment(ourCustom({ easyCreditCaptureError: 'CaptureBookingFailed (400)' }), [charge('Failure')]),
      );

      await captureAndRecordError(PAYMENT_ID);

      expect(updatePayment).not.toHaveBeenCalled();
    });

    it('should clear the error when the Charge is Success', async () => {
      const failedBefore = payment(ourCustom({ easyCreditCaptureError: 'old' }), [charge('Success')]);
      mock(getPaymentById).mockResolvedValue(failedBefore);

      await captureAndRecordError(PAYMENT_ID);

      expect(updatePayment).toHaveBeenCalledWith(failedBefore, [
        { action: 'setCustomField', name: 'easyCreditCaptureError', value: undefined },
      ]);
    });

    it('should not fail the capture when clearing fails', async () => {
      mock(getPaymentById).mockResolvedValue(payment(ourCustom({ easyCreditCaptureError: 'old' })));
      mock(updatePayment).mockRejectedValue(new Error('ct down'));

      await expect(captureAndRecordError(PAYMENT_ID)).resolves.toBeUndefined();

      expect(log.warn).toHaveBeenCalled();
    });
  });
});

describe('describeCaptureError', () => {
  it('describes an easyCredit capture error with code, status, title and reason', () => {
    const error = new ConnectorError({
      code: ErrorCode.CaptureFailed,
      httpErrorStatus: 400,
      message: 'CONSTRAINT_VIOLATION',
      fields: { title: 'CONSTRAINT_VIOLATION', violations: [{ message: 'Booking not allowed' }] },
    });

    expect(describeCaptureError(error)).toBe('CaptureFailed (400): CONSTRAINT_VIOLATION Reason: Booking not allowed');
  });

  it('still reads the reason of a failed booking', () => {
    const error = new ConnectorError({
      code: ErrorCode.CaptureBookingFailed,
      httpErrorStatus: 400,
      message: 'Booking failed',
      fields: { reason: 'Declined' },
    });

    expect(describeCaptureError(error)).toBe('CaptureBookingFailed (400): Booking failed Reason: Declined');
  });
});
