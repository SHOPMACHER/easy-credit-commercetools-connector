import { Errorx } from '@commercetools/connect-payments-sdk';
import { ECBooking } from '../types/payment.types';

// Like easyCredit's Shopware plugin, no capture is sent after a failed one: its 409 cannot tell a refusal from a
// duplicate. That 409 is verified only for an expired transaction.
export const captureBookingFailedError = (booking: ECBooking): Errorx =>
  new Errorx({
    code: 'CaptureBookingFailed',
    message:
      'easyCredit failed the capture of this payment, so no further capture is sent. ' +
      'Check the transaction in the easyCredit merchant portal.',
    httpErrorStatus: 400,
    ...(booking.message?.messageEN && { fields: { reason: booking.message.messageEN } }),
  });

// easyCredit API errors carry their violations as an array, a failed booking carries `{ reason }`.
const reasonOf = (fields: unknown): string | undefined => {
  if (Array.isArray(fields)) {
    const messages = fields
      .map((violation) => (violation as { message?: unknown })?.message)
      .filter((message): message is string => typeof message === 'string' && message !== '');
    return messages.length ? messages.join('; ') : undefined;
  }
  const reason = (fields as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' ? reason : undefined;
};

// "<code> (<status>): <message> Reason: <reason>"; easyCredit errors often repeat their title as code and message.
export const describeCaptureError = (error: unknown): string => {
  if (!(error instanceof Errorx)) {
    return error instanceof Error ? error.message : String(error);
  }
  const status = error.httpErrorStatus ? ` (${error.httpErrorStatus})` : '';
  const message = error.message && error.message !== error.code ? `: ${error.message}` : '';
  const reason = reasonOf(error.fields);
  return `${error.code}${status}${message}${reason ? ' Reason: ' + reason : ''}`;
};
