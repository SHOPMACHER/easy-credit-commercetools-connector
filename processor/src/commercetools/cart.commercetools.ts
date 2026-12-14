import { Cart } from '@commercetools/connect-payments-sdk';
import { toCommercetoolsError } from './error.commercetools';
import { ConnectorError } from '../libs/fastify/connector-error';
import { ErrorCode } from '../utils/constant.utils';
import { createApiRoot } from '../client/create.client';
import { log } from '../libs/logger';
import { CartUpdateAction } from '@commercetools/platform-sdk/dist/declarations/src/generated/models/cart';

export const getCartById = async (cartId: string) => {
  try {
    const response = await createApiRoot().carts().withId({ ID: cartId }).get().execute();

    const { body: cartObject } = response;

    return cartObject;
  } catch (error: any) {
    log.error('Error in getting CommerceTools Cart', error);

    throw toCommercetoolsError(error, { notFound: ErrorCode.CartNotFound });
  }
};

// Undefined when no cart holds the payment, e.g. after a newer attempt removed it from the cart.
export const findCartByPaymentId = async (paymentId: string): Promise<Cart | undefined> => {
  const carts = await createApiRoot()
    .carts()
    .get({
      queryArgs: {
        where: `paymentInfo(payments(id="${paymentId}"))`,
        limit: 1,
      },
    })
    .execute();

  return carts.body.results[0];
};

export const getCartByPaymentId = async (paymentId: string) => {
  const cart = await findCartByPaymentId(paymentId);

  if (!cart) {
    log.error(`Cart not found for payment ID: ${paymentId}`);

    throw new ConnectorError({
      code: ErrorCode.CartNotFound,
      message: 'Cart not found.',
      httpErrorStatus: 404,
    });
  }

  return cart;
};

export async function updateCart(cart: Cart, updateActions: CartUpdateAction[]): Promise<Cart> {
  try {
    const response = await createApiRoot()
      .carts()
      .withId({ ID: cart.id })
      .post({
        body: {
          version: cart.version,
          actions: updateActions,
        },
      })
      .execute();
    const { body: cartObject } = response;

    return cartObject;
  } catch (error: any) {
    // The request body and the error message (InvalidField quotes the rejected value) can hold the shopper's data.
    // The thrown error is logged again by the error handler, so it carries no commercetools message either.
    const errors = error?.body?.errors?.map(({ code, field }: { code?: string; field?: string }) => ({ code, field }));
    log.error('Error in updateCart', {
      cartId: cart.id,
      code: error?.code,
      statusCode: error?.statusCode,
      errors,
    });

    throw toCommercetoolsError(error, {
      notFound: ErrorCode.CartNotFound,
      message: 'The cart update failed.',
      fields: errors,
    });
  }
}
