import { getCartById, getCartByPaymentId, updateCart } from '../../src/commercetools/cart.commercetools';
import { createApiRoot } from '../../src/client/create.client';
import { log } from '../../src/libs/logger';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { CartUpdateAction } from '@commercetools/platform-sdk/dist/declarations/src/generated/models/cart';

jest.mock('../../src/client/create.client');
jest.mock('../../src/libs/logger');

describe('Cart Functions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getCartById', () => {
    const cartId = 'cart123';

    it('should successfully fetch a cart by ID and return the cart object', async () => {
      const mockResponse = { body: { id: cartId, totalPrice: { centAmount: 10000 } } };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            get: () => ({
              execute: jest.fn().mockResolvedValue(mockResponse),
            }),
          }),
        }),
      });

      const result = await getCartById(cartId);

      expect(result).toEqual(mockResponse.body);
      expect(createApiRoot).toHaveBeenCalled();
    });

    it('should log an error and throw an Errorx if the request fails', async () => {
      const errorResponse = {
        code: 'NotFoundError',
        body: { message: 'Cart not found', errors: [{ field: 'id', message: 'Invalid cart ID' }] },
        statusCode: 404,
      };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            get: () => ({
              execute: jest.fn().mockRejectedValue(errorResponse),
            }),
          }),
        }),
      });

      await expect(getCartById(cartId)).rejects.toThrow(Errorx);
      expect(log.error).toHaveBeenCalledWith('Error in getting CommerceTools Cart', errorResponse);
    });

    it('should throw CartNotFound with status 404 if commercetools returns 404', async () => {
      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            get: () => ({
              execute: jest
                .fn()
                .mockRejectedValue({ statusCode: 404, body: { errors: [{ code: 'ResourceNotFound' }] } }),
            }),
          }),
        }),
      });

      await expect(getCartById(cartId)).rejects.toMatchObject({ code: 'CartNotFound', httpErrorStatus: 404 });
    });
  });

  describe('getCartByPaymentId', () => {
    const mockCart = {
      id: 'cart123',
      version: 1,
      paymentInfo: {
        payments: [{ id: 'payment123' }],
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should successfully fetch a cart by paymentId', async () => {
      const mockResponse = {
        body: {
          count: 1,
          results: [mockCart],
        },
      };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          get: () => ({
            execute: jest.fn().mockResolvedValue(mockResponse),
          }),
        }),
      });

      const result = await getCartByPaymentId('payment123');
      expect(result).toEqual(mockCart);
    });

    it('should throw CartNotFound error when no cart is found', async () => {
      const mockResponse = {
        body: {
          count: 0,
          results: [],
        },
      };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          get: () => ({
            execute: jest.fn().mockResolvedValue(mockResponse),
          }),
        }),
      });

      await expect(getCartByPaymentId('invalidPaymentId')).rejects.toThrow(Errorx);
      await expect(getCartByPaymentId('invalidPaymentId')).rejects.toThrow('Cart not found.');
    });
  });

  describe('updateCart', () => {
    const cart = {
      id: 'cart123',
      version: 1,
      cartState: 'Active',
      totalPrice: {
        centAmount: 10000,
        currencyCode: 'EUR',
        fractionDigits: 2,
      },
      billingAddress: {
        firstName: 'John',
        lastName: 'Doe',
        country: 'DE',
      },
      shippingAddress: {
        firstName: 'John',
        lastName: 'Doe',
        country: 'DE',
      },
      lineItems: [
        {
          id: 'lineItem123',
          quantity: 2,
          price: {
            centAmount: 5000,
            currencyCode: 'EUR',
          },
        },
      ],
    };
    const updateActions: CartUpdateAction[] = [
      { action: 'changeLineItemQuantity', lineItemId: 'lineItem123', quantity: 2 },
    ];

    it('should successfully update the cart and return the updated cart object', async () => {
      const mockResponse = { body: { id: cart.id, version: 2, lineItems: [{ id: 'lineItem123', quantity: 2 }] } };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            post: () => ({
              execute: jest.fn().mockResolvedValue(mockResponse),
            }),
          }),
        }),
      });

      // @ts-expect-error test
      const result = await updateCart(cart, updateActions);

      expect(result).toEqual(mockResponse.body);
      expect(createApiRoot).toHaveBeenCalled();
    });

    it('should map a 404 to CartNotFound and keep the fields and message', async () => {
      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            post: () => ({
              execute: jest.fn().mockRejectedValue({
                statusCode: 404,
                body: { message: 'gone', errors: [{ code: 'ResourceNotFound', field: 'id', message: 'x' }] },
              }),
            }),
          }),
        }),
      });

      // @ts-expect-error test
      await expect(updateCart(cart, updateActions)).rejects.toMatchObject({
        code: 'CartNotFound',
        httpErrorStatus: 404,
        message: 'The cart update failed.',
        fields: [{ code: 'ResourceNotFound', field: 'id' }],
      });
    });

    it('should log an error without the rejected value and throw an Errorx if the update request fails', async () => {
      const errorResponse = {
        code: 'InvalidField',
        body: {
          message: "The value 'jane@example.com' is not valid for field 'email'.",
          errors: [{ code: 'InvalidField', field: 'email', invalidValue: 'jane@example.com', message: 'invalid' }],
        },
        statusCode: 400,
      };

      (createApiRoot as jest.Mock).mockReturnValue({
        carts: () => ({
          withId: () => ({
            post: () => ({
              execute: jest.fn().mockRejectedValue(errorResponse),
            }),
          }),
        }),
      });

      // @ts-expect-error test
      const error = await updateCart(cart, updateActions).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Errorx);
      expect(error).toMatchObject({
        code: 'CommercetoolsError',
        httpErrorStatus: 400,
        message: 'The cart update failed.',
        fields: [{ code: 'InvalidField', field: 'email' }],
      });
      expect(log.error).toHaveBeenCalledWith('Error in updateCart', {
        cartId: cart.id,
        code: 'InvalidField',
        statusCode: 400,
        errors: [{ code: 'InvalidField', field: 'email' }],
      });
      expect(JSON.stringify(jest.mocked(log.error).mock.calls)).not.toContain('jane@example.com');
      expect((error as Errorx).message).not.toContain('jane@example.com');
      expect(JSON.stringify((error as Errorx).fields)).not.toContain('jane@example.com');
    });
  });
});
