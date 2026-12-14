import { Errorx, Payment } from '@commercetools/connect-payments-sdk';
import { PaymentUpdateAction } from '@commercetools/platform-sdk';
import { getOrderByPaymentId, updateOrder } from '../commercetools/order.commercetools';
import { getPaymentById, updatePayment } from '../commercetools/payment.commercetools';
import { log } from '../libs/logger';
import { describeCaptureError } from '../utils/captureError.utils';
import { isShipmentStateCaptureEnabled } from '../utils/config.utils';
import { getActiveCaptureTransaction } from '../utils/payment.utils';
import { EASYCREDIT_CAPTURE_ERROR_FIELD, getPaymentCustomTypeKey } from '../utils/constant.utils';
import { isEasyCreditPayment } from '../validators/payment.validators';

const errorFieldAction = (payment: Payment, value: string | undefined): PaymentUpdateAction | undefined => {
  // A FAILED booking can fail the Charge right after the capture; keep the error the notification wrote then.
  if (value === undefined && !getActiveCaptureTransaction(payment)) {
    return undefined;
  }
  if (payment.custom) {
    // Fails with 400 if the payment holds another connector's type; replacing that type would wipe its fields.
    return payment.custom.fields?.[EASYCREDIT_CAPTURE_ERROR_FIELD] === value
      ? undefined
      : { action: 'setCustomField', name: EASYCREDIT_CAPTURE_ERROR_FIELD, value };
  }
  return value === undefined
    ? undefined
    : {
        action: 'setCustomType',
        type: { typeId: 'type', key: getPaymentCustomTypeKey() },
        fields: { [EASYCREDIT_CAPTURE_ERROR_FIELD]: value },
      };
};

const writeErrorField = async (paymentId: string, value: string | undefined): Promise<void> => {
  // The capture changed the payment version, so read it fresh; one retry covers a parallel notification.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const payment = await getPaymentById(paymentId);
    // Another PSP's payment must not get our custom type.
    const action = isEasyCreditPayment(payment) ? errorFieldAction(payment, value) : undefined;
    if (!action) {
      return;
    }
    try {
      await updatePayment(payment, [action]);
      return;
    } catch (error: unknown) {
      if ((error as Partial<Errorx>)?.httpErrorStatus !== 409 || attempt === 2) {
        throw error;
      }
    }
  }
};

export const recordErrorField = (paymentId: string, value: string | undefined): Promise<void> =>
  writeErrorField(paymentId, value).catch((error: unknown) => {
    log.warn('Could not write the capture error field on the payment', { paymentId, error });
  });

const markOrderPaymentFailed = async (paymentId: string): Promise<void> => {
  // One retry covers a parallel order update.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const order = await getOrderByPaymentId(paymentId);
    if (!order || order.paymentState === 'Failed') {
      return;
    }
    try {
      await updateOrder(order, [{ action: 'changePaymentState', paymentState: 'Failed' }]);
      return;
    } catch (error: unknown) {
      if ((error as Partial<Errorx>)?.httpErrorStatus !== 409 || attempt === 2) {
        throw error;
      }
    }
  }
};

// For a capture that easyCredit fails after it accepted it; the shipment update has long been saved by then.
export const recordLateCaptureFailure = async (paymentId: string, error: Errorx): Promise<void> => {
  await recordErrorField(paymentId, describeCaptureError(error));
  if (!isShipmentStateCaptureEnabled()) {
    return;
  }
  await markOrderPaymentFailed(paymentId).catch((updateError: unknown) => {
    log.warn('Could not set the order paymentState to Failed', { paymentId, error: updateError });
  });
};
