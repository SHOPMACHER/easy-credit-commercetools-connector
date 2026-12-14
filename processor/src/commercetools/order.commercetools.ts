import { Errorx } from '@commercetools/connect-payments-sdk';
import { Order, OrderUpdateAction } from '@commercetools/platform-sdk';
import { createApiRoot } from '../client/create.client';

export type CustomerOrderHistory = {
  numberOfOrders: number;
  // yyyy-MM-dd of the oldest order, absent without orders
  firstOrderDate?: string;
};

export const getOrderHistoryOfCustomer = async (customerId: string): Promise<CustomerOrderHistory> => {
  const {
    body: { total, results },
  } = await createApiRoot()
    .orders()
    .get({
      queryArgs: {
        where: 'customerId = :customerId',
        'var.customerId': customerId,
        sort: 'createdAt asc',
        limit: 1,
        withTotal: true,
      },
    })
    .execute();

  return {
    numberOfOrders: total ?? 0,
    ...(results[0] && { firstOrderDate: results[0].createdAt.slice(0, 10) }),
  };
};

// Callers check httpErrorStatus; the raw SDK error only has statusCode and carries the request, which can hold PII.
const toErrorx = (error: unknown): Errorx => {
  const sdkError = error as {
    code?: unknown;
    statusCode?: number;
    message?: string;
    body?: { message?: string; errors?: unknown };
  };
  // A network error has statusCode and code 0.
  const status = sdkError?.statusCode;
  return new Errorx({
    code: typeof sdkError?.code === 'string' && sdkError.code ? sdkError.code : 'CommercetoolsError',
    message: sdkError?.body?.message ?? sdkError?.message ?? 'commercetools request failed',
    httpErrorStatus: status && status >= 100 ? status : 500,
    fields: sdkError?.body?.errors as Record<string, unknown> | undefined,
  });
};

export const getOrderByPaymentId = async (paymentId: string): Promise<Order | undefined> => {
  try {
    const {
      body: { results },
    } = await createApiRoot()
      .orders()
      .get({ queryArgs: { where: 'paymentInfo(payments(id = :paymentId))', 'var.paymentId': paymentId, limit: 1 } })
      .execute();
    return results[0];
  } catch (error: unknown) {
    throw toErrorx(error);
  }
};

export const updateOrder = async (order: Order, actions: OrderUpdateAction[]): Promise<Order> => {
  try {
    const { body } = await createApiRoot()
      .orders()
      .withId({ ID: order.id })
      .post({ body: { version: order.version, actions } })
      .execute();
    return body;
  } catch (error: unknown) {
    throw toErrorx(error);
  }
};
