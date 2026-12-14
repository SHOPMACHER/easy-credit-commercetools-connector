import { describe, expect, test } from '@jest/globals';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { ConnectorError } from '../../../src/libs/fastify/connector-error';
import { ErrorCode } from '../../../src/utils/constant.utils';

describe('ConnectorError', () => {
  test('is an Errorx with the given code, status and fields', () => {
    const error = new ConnectorError({
      code: ErrorCode.RefundsPending,
      message: 'm',
      httpErrorStatus: 400,
      fields: { a: 1 },
    });
    expect(error).toBeInstanceOf(Errorx);
    expect(error).toMatchObject({ code: 'RefundsPending', httpErrorStatus: 400, fields: { a: 1 } });
  });
});
