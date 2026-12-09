import {
  getOrderByPaymentId,
  getOrderHistoryOfCustomer,
  updateOrder,
} from '../../src/commercetools/order.commercetools';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { createApiRoot } from '../../src/client/create.client';

jest.mock('../../src/client/create.client');

const mockOrders = (body: unknown) => {
  const get = jest.fn().mockReturnValue({ execute: jest.fn().mockResolvedValue({ body }) });
  (createApiRoot as jest.Mock).mockReturnValue({ orders: jest.fn(() => ({ get })) });
  return get;
};

describe('getOrderHistoryOfCustomer', () => {
  it('should count the orders and read the date of the oldest one', async () => {
    const get = mockOrders({ total: 4, results: [{ createdAt: '2023-11-03T07:59:35.132Z' }] });

    await expect(getOrderHistoryOfCustomer('customer-1')).resolves.toEqual({
      numberOfOrders: 4,
      firstOrderDate: '2023-11-03',
    });
    expect(get).toHaveBeenCalledWith({
      queryArgs: {
        where: 'customerId = :customerId',
        'var.customerId': 'customer-1',
        sort: 'createdAt asc',
        limit: 1,
        withTotal: true,
      },
    });
  });

  it('should have no date and 0 orders without orders', async () => {
    mockOrders({ results: [] });

    await expect(getOrderHistoryOfCustomer('customer-1')).resolves.toEqual({ numberOfOrders: 0 });
  });
});

describe('getOrderByPaymentId', () => {
  it('should find the order that references the payment', async () => {
    const get = mockOrders({ results: [{ id: 'order-1' }] });

    await expect(getOrderByPaymentId('payment-1')).resolves.toEqual({ id: 'order-1' });
    expect(get).toHaveBeenCalledWith({
      queryArgs: { where: 'paymentInfo(payments(id = :paymentId))', 'var.paymentId': 'payment-1', limit: 1 },
    });
  });

  it('should return undefined without an order', async () => {
    mockOrders({ results: [] });

    await expect(getOrderByPaymentId('payment-1')).resolves.toBeUndefined();
  });
});

describe('updateOrder', () => {
  it('should post the actions with the order version', async () => {
    const post = jest
      .fn()
      .mockReturnValue({ execute: jest.fn().mockResolvedValue({ body: { id: 'order-1', version: 4 } }) });
    const withId = jest.fn(() => ({ post }));
    (createApiRoot as jest.Mock).mockReturnValue({ orders: jest.fn(() => ({ withId })) });
    const actions = [{ action: 'changePaymentState' as const, paymentState: 'Failed' as const }];

    await expect(updateOrder({ id: 'order-1', version: 3 } as never, actions)).resolves.toEqual({
      id: 'order-1',
      version: 4,
    });
    expect(withId).toHaveBeenCalledWith({ ID: 'order-1' });
    expect(post).toHaveBeenCalledWith({ body: { version: 3, actions } });
  });
});

describe('order request errors', () => {
  const sdkError = {
    code: 'ConcurrentModification',
    statusCode: 409,
    body: { message: 'Version mismatch', errors: [{ code: 'ConcurrentModification' }] },
    originalRequest: { body: { email: 'shopper@example.com' } },
  };

  it('should turn an update error into an Errorx with the HTTP status and without the request', async () => {
    const post = jest.fn().mockReturnValue({ execute: jest.fn().mockRejectedValue(sdkError) });
    (createApiRoot as jest.Mock).mockReturnValue({ orders: jest.fn(() => ({ withId: jest.fn(() => ({ post })) })) });

    const error = await updateOrder({ id: 'order-1', version: 3 } as never, []).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Errorx);
    expect(error).toMatchObject({ code: 'ConcurrentModification', httpErrorStatus: 409, message: 'Version mismatch' });
    expect(JSON.stringify(error)).not.toContain('shopper@example.com');
  });

  it.each([
    ['a plain error', new Error('socket hang up')],
    ['a network error', Object.assign(new Error('socket hang up'), { name: 'NetworkError', code: 0, statusCode: 0 })],
  ])('should turn %s into an Errorx with status 500 and its message', async (_, sdkFailure) => {
    const get = jest.fn().mockReturnValue({ execute: jest.fn().mockRejectedValue(sdkFailure) });
    (createApiRoot as jest.Mock).mockReturnValue({ orders: jest.fn(() => ({ get })) });

    await expect(getOrderByPaymentId('payment-1')).rejects.toMatchObject({
      code: 'CommercetoolsError',
      httpErrorStatus: 500,
      message: 'socket hang up',
    });
  });
});
