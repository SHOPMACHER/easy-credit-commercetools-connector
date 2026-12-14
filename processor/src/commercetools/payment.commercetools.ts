import { Payment, PaymentDraft } from '@commercetools/connect-payments-sdk';
import { toCommercetoolsError } from './error.commercetools';
import { ConnectorError } from '../libs/fastify/connector-error';
import { ErrorCode } from '../utils/constant.utils';
import { createApiRoot } from '../client/create.client';
import { log } from '../libs/logger';
import { PaymentUpdateAction } from '@commercetools/platform-sdk/dist/declarations/src/generated/models/payment';

export const getPaymentById = async (paymentId: string) => {
  try {
    const response = await createApiRoot().payments().withId({ ID: paymentId }).get().execute();

    const { body: paymentObject } = response;

    return paymentObject;
  } catch (error: any) {
    log.error('Error in getting CommerceTools Payment', error);

    throw toCommercetoolsError(error, { notFound: ErrorCode.PaymentNotFound });
  }
};

export async function updatePayment(payment: Payment, updateActions: PaymentUpdateAction[]): Promise<Payment> {
  try {
    const response = await createApiRoot()
      .payments()
      .withId({ ID: payment.id })
      .post({
        body: {
          version: payment.version,
          actions: updateActions,
        },
      })
      .execute();
    const { body: paymentObject } = response;

    return paymentObject;
  } catch (error: any) {
    // The raw SDK error carries the request body, which can hold the shopper's address and email.
    log.error('Error in updatePayment', {
      paymentId: payment.id,
      code: error?.code,
      statusCode: error?.statusCode,
      message: error?.body?.message,
    });

    throw toCommercetoolsError(error, { notFound: ErrorCode.PaymentNotFound });
  }
}

export async function createPayment(payment: PaymentDraft): Promise<Payment> {
  try {
    const response = await createApiRoot()
      .payments()
      .post({
        body: payment,
      })
      .execute();
    const { body: paymentObject } = response;

    return paymentObject;
  } catch (error: any) {
    log.error('Error in createPayment', error);

    throw toCommercetoolsError(error);
  }
}

export const getPaymentByEasyCreditRefundBookingId = async (ecRefundBookingId: string): Promise<Payment> => {
  const payments = await createApiRoot()
    .payments()
    .get({
      queryArgs: {
        where: `transactions(id="${ecRefundBookingId}")`,
      },
    })
    .execute();

  const results = payments.body.results;

  if (results.length !== 1) {
    log.error('There is not any assigned payment');

    throw new ConnectorError({
      code: ErrorCode.PaymentNotFound,
      message: 'There is not any assigned payment',
      httpErrorStatus: 404,
    });
  }

  log.info(`Found payment with id ${results[0].id}`);

  return results[0];
};
