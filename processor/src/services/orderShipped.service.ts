import { Errorx, Payment } from '@commercetools/connect-payments-sdk';
import { Delivery, Order, PaymentReference } from '@commercetools/platform-sdk';
import { getPaymentById } from '../commercetools/payment.commercetools';
import { log } from '../libs/logger';
import { getSuccessCaptureTransactions, getSuccessTransaction } from '../utils/payment.utils';
import { isEasyCreditPayment } from '../validators/payment.validators';
import { captureAndRecordError } from './captureError.service';

// maxLength of trackingNumber in the easyCredit capture request.
const MAX_TRACKING_NUMBER_LENGTH = 50;

export const getTrackingNumber = (order: Order): string | undefined => {
  const deliveries: Delivery[] = [
    ...(order.shippingInfo?.deliveries ?? []),
    ...(order.shipping ?? []).flatMap((shipping) => shipping.shippingInfo?.deliveries ?? []),
  ];
  const trackingId = deliveries.at(-1)?.parcels?.find((parcel) => parcel.trackingData?.trackingId)
    ?.trackingData?.trackingId;

  if (trackingId && trackingId.length > MAX_TRACKING_NUMBER_LENGTH) {
    log.info('Tracking number too long for easyCredit, capturing without it', { orderId: order.id });
    return undefined;
  }
  return trackingId;
};

// A reference to a deleted payment has no obj and reads as 404; it is not a payment the connector can capture.
const resolvePayment = async (reference: PaymentReference): Promise<Payment | undefined> => {
  if (reference.obj) {
    return reference.obj;
  }
  try {
    return await getPaymentById(reference.id);
  } catch (error: unknown) {
    if ((error as Partial<Errorx>)?.httpErrorStatus === 404) {
      log.info('Payment of the order not found, skipped', { paymentId: reference.id });
      return undefined;
    }
    throw error;
  }
};

const isCapturable = (payment: Payment | undefined): payment is Payment =>
  !!payment &&
  isEasyCreditPayment(payment) &&
  !!getSuccessTransaction(payment) &&
  getSuccessCaptureTransactions(payment).length === 0;

export const handleOrderShipped = async (order: Order): Promise<{ captureFailed: boolean }> => {
  const trackingNumber = getTrackingNumber(order);
  let captureFailed = false;

  for (const reference of order.paymentInfo?.payments ?? []) {
    try {
      const payment = await resolvePayment(reference);
      if (!isCapturable(payment)) {
        continue;
      }
      await captureAndRecordError(payment.id, trackingNumber);
    } catch (error: unknown) {
      captureFailed = true;
      log.error('Automatic easyCredit capture failed', {
        orderId: order.id,
        paymentId: reference.id,
        code: error instanceof Errorx ? error.code : undefined,
        error,
      });
    }
  }

  return { captureFailed };
};
