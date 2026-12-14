import { toCommercetoolsError } from '../../src/commercetools/error.commercetools';
import { ConnectorError } from '../../src/libs/fastify/connector-error';
import { ErrorCode } from '../../src/utils/constant.utils';

describe('toCommercetoolsError', () => {
  it('maps a payment 404 to PaymentNotFound', () =>
    expect(
      toCommercetoolsError(
        { statusCode: 404, body: { errors: [{ code: 'ResourceNotFound' }] } },
        { notFound: ErrorCode.PaymentNotFound },
      ),
    ).toMatchObject({ code: 'PaymentNotFound', httpErrorStatus: 404, fields: [{ code: 'ResourceNotFound' }] }));

  it('maps a 404 without a notFound code to CommercetoolsError', () =>
    expect(toCommercetoolsError({ statusCode: 404, body: {} }, {})).toMatchObject({
      code: 'CommercetoolsError',
      httpErrorStatus: 404,
    }));

  it('maps a 409 to ConcurrentModification', () =>
    expect(
      toCommercetoolsError({ statusCode: 409, body: { errors: [{ code: 'ConcurrentModification' }] } }, {}),
    ).toMatchObject({ code: 'ConcurrentModification', httpErrorStatus: 409 }));

  it('maps other errors to CommercetoolsError with the commercetools status', () =>
    expect(
      toCommercetoolsError({ statusCode: 400, body: { errors: [{ code: 'InvalidOperation' }] } }, {}),
    ).toMatchObject({ code: 'CommercetoolsError', httpErrorStatus: 400 }));

  it('maps a network error without status or body to CommercetoolsError 500', () => {
    const error = toCommercetoolsError({ code: 0, statusCode: 0, message: 'socket hang up' }, {});
    expect(error).toBeInstanceOf(ConnectorError);
    expect(error).toMatchObject({
      code: 'CommercetoolsError',
      httpErrorStatus: 500,
      message: 'socket hang up',
    });
  });

  it('prefers opts.fields and opts.message over the response body', () =>
    expect(
      toCommercetoolsError(
        { statusCode: 400, body: { message: 'quotes a value', errors: [{ code: 'InvalidField', field: 'a' }] } },
        { message: 'The cart update failed.', fields: [{ code: 'InvalidField' }] },
      ),
    ).toMatchObject({ message: 'The cart update failed.', fields: [{ code: 'InvalidField' }] }));

  it('falls back to the default message for a non-object error', () =>
    expect(toCommercetoolsError(undefined, {})).toMatchObject({
      message: 'commercetools request failed',
      httpErrorStatus: 500,
    }));
});
