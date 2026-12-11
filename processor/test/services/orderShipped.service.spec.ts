import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { Order } from '@commercetools/platform-sdk';
import { getTrackingNumber, handleOrderShipped } from '../../src/services/orderShipped.service';
import { captureAndRecordError } from '../../src/services/captureError.service';
import { getPaymentById } from '../../src/commercetools/payment.commercetools';
import { log } from '../../src/libs/logger';

jest.mock('../../src/services/captureError.service');
jest.mock('../../src/commercetools/payment.commercetools');
jest.mock('../../src/libs/logger');

type AnyFn = (...args: any[]) => any;
const mock = (fn: unknown) => fn as jest.Mock<AnyFn>;

const delivery = (...trackingIds: (string | undefined)[]) => ({
  id: `delivery-${trackingIds.join('-')}`,
  items: [],
  parcels: trackingIds.map((trackingId, i) => ({
    id: `parcel-${i}`,
    ...(trackingId && { trackingData: { trackingId } }),
  })),
});

const easyCreditPayment = (id: string, authorizationState = 'Success') => ({
  id,
  paymentMethodInfo: { paymentInterface: 'easycredit', method: 'INSTALLMENT_PAYMENT' },
  transactions: [{ id: 'auth', type: 'Authorization', state: authorizationState }],
});

const order = (fields: object) => ({ id: 'order-1', ...fields }) as unknown as Order;

describe('getTrackingNumber', () => {
  it('should take the first parcel of the last delivery', () => {
    const shipped = order({ shippingInfo: { deliveries: [delivery('OLD'), delivery('NEW-1', 'NEW-2')] } });

    expect(getTrackingNumber(shipped)).toBe('NEW-1');
  });

  it('should read the deliveries of a multi shipping order', () => {
    const shipped = order({
      shipping: [{ shippingInfo: { deliveries: [delivery('A')] } }, { shippingInfo: { deliveries: [delivery('B')] } }],
    });

    expect(getTrackingNumber(shipped)).toBe('B');
  });

  it.each([
    ['no shipping info', order({})],
    ['no deliveries', order({ shippingInfo: { deliveries: [] } })],
    ['a delivery without parcels', order({ shippingInfo: { deliveries: [delivery()] } })],
    ['a parcel without tracking data', order({ shippingInfo: { deliveries: [delivery(undefined)] } })],
  ])('should be undefined for %s', (_, shipped) => {
    expect(getTrackingNumber(shipped)).toBeUndefined();
  });

  it('should drop a tracking number longer than easyCredit accepts', () => {
    const shipped = order({ shippingInfo: { deliveries: [delivery('X'.repeat(51))] } });

    expect(getTrackingNumber(shipped)).toBeUndefined();
    expect(log.info).toHaveBeenCalled();
  });

  it('should keep a tracking number of 50 characters', () => {
    const shipped = order({ shippingInfo: { deliveries: [delivery('X'.repeat(50))] } });

    expect(getTrackingNumber(shipped)).toBe('X'.repeat(50));
  });
});

describe('handleOrderShipped', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mock(captureAndRecordError).mockResolvedValue(undefined);
  });

  const withPayments = (...payments: object[]) =>
    order({
      shippingInfo: { deliveries: [delivery('TRACK-1')] },
      paymentInfo: { payments },
    });

  it('should capture the authorized easyCredit payment from the expanded reference', async () => {
    const shipped = withPayments({ typeId: 'payment', id: 'pay-1', obj: easyCreditPayment('pay-1') });

    await expect(handleOrderShipped(shipped)).resolves.toEqual({ captureFailed: false });

    expect(captureAndRecordError).toHaveBeenCalledWith('pay-1', 'TRACK-1');
    expect(getPaymentById).not.toHaveBeenCalled();
  });

  it('should read a payment that is not expanded', async () => {
    mock(getPaymentById).mockResolvedValue(easyCreditPayment('pay-1'));

    await handleOrderShipped(withPayments({ typeId: 'payment', id: 'pay-1' }));

    expect(getPaymentById).toHaveBeenCalledWith('pay-1');
    expect(captureAndRecordError).toHaveBeenCalledWith('pay-1', 'TRACK-1');
  });

  it.each([
    ['another payment method', { ...easyCreditPayment('pay-1'), paymentMethodInfo: { paymentInterface: 'paypal' } }],
    ['an easyCredit payment that is not authorized', easyCreditPayment('pay-1', 'Pending')],
  ])('should skip %s', async (_, payment) => {
    await expect(handleOrderShipped(withPayments({ typeId: 'payment', id: 'pay-1', obj: payment }))).resolves.toEqual({
      captureFailed: false,
    });

    expect(captureAndRecordError).not.toHaveBeenCalled();
  });

  it('should do nothing for an order without payments', async () => {
    await expect(handleOrderShipped(order({}))).resolves.toEqual({ captureFailed: false });

    expect(captureAndRecordError).not.toHaveBeenCalled();
  });

  it('should report a failed capture and log it with the order and payment', async () => {
    mock(captureAndRecordError).mockRejectedValue(
      new Errorx({ code: 'CaptureBookingFailed', message: 'failed', httpErrorStatus: 400 }),
    );

    await expect(
      handleOrderShipped(withPayments({ typeId: 'payment', id: 'pay-1', obj: easyCreditPayment('pay-1') })),
    ).resolves.toEqual({ captureFailed: true });

    expect(log.error).toHaveBeenCalledWith(
      'Automatic easyCredit capture failed',
      expect.objectContaining({ orderId: 'order-1', paymentId: 'pay-1', code: 'CaptureBookingFailed' }),
    );
  });

  it('should skip a payment reference whose payment was deleted', async () => {
    mock(getPaymentById).mockRejectedValue(new Errorx({ code: '404', message: 'not found', httpErrorStatus: 404 }));

    await expect(handleOrderShipped(withPayments({ typeId: 'payment', id: 'gone' }))).resolves.toEqual({
      captureFailed: false,
    });

    expect(captureAndRecordError).not.toHaveBeenCalled();
  });

  it('should not capture or read again a payment that is already captured', async () => {
    const captured = {
      ...easyCreditPayment('pay-1'),
      transactions: [
        { id: 'auth', type: 'Authorization', state: 'Success' },
        { id: 'charge', type: 'Charge', state: 'Success' },
      ],
    };

    await expect(handleOrderShipped(withPayments({ typeId: 'payment', id: 'pay-1', obj: captured }))).resolves.toEqual({
      captureFailed: false,
    });

    expect(captureAndRecordError).not.toHaveBeenCalled();
  });

  it('should report a payment that cannot be read as failed', async () => {
    mock(getPaymentById).mockRejectedValue(new Error('ct down'));

    await expect(handleOrderShipped(withPayments({ typeId: 'payment', id: 'pay-1' }))).resolves.toEqual({
      captureFailed: true,
    });
  });

  it('should still capture the other payments after one failed', async () => {
    mock(captureAndRecordError).mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);

    const result = await handleOrderShipped(
      withPayments(
        { typeId: 'payment', id: 'pay-1', obj: easyCreditPayment('pay-1') },
        { typeId: 'payment', id: 'pay-2', obj: easyCreditPayment('pay-2') },
      ),
    );

    expect(result).toEqual({ captureFailed: true });
    expect(captureAndRecordError).toHaveBeenCalledWith('pay-2', 'TRACK-1');
  });
});
