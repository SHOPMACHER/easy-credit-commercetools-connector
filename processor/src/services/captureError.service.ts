import { describeCaptureError } from '../utils/captureError.utils';
import { recordErrorField } from './captureErrorField.service';
import { handleCapturePayment } from './payment.service';

export const captureAndRecordError = async (paymentId: string, trackingNumber?: string): Promise<void> => {
  try {
    await handleCapturePayment(paymentId, trackingNumber);
  } catch (error: unknown) {
    await recordErrorField(paymentId, describeCaptureError(error));
    throw error;
  }
  await recordErrorField(paymentId, undefined);
};
