import { ConnectorError } from '../libs/fastify/connector-error';
import { ErrorCode } from '../utils/constant.utils';

type SdkError = {
  statusCode?: number;
  message?: string;
  body?: { message?: string; errors?: Array<{ code?: string }> };
};

// The raw SDK error carries the request, which can hold PII, so only code, status, message and fields are copied.
export const toCommercetoolsError = (
  error: unknown,
  opts: { notFound?: ErrorCode; message?: string; fields?: object } = {},
): ConnectorError => {
  const sdkError = (error ?? {}) as SdkError;
  const status = sdkError.statusCode;
  const firstCode = sdkError.body?.errors?.[0]?.code;

  let code: ErrorCode = ErrorCode.CommercetoolsError;
  let httpErrorStatus = status && status >= 100 ? status : 500;
  if (status === 404 || firstCode === 'ResourceNotFound') {
    code = opts.notFound ?? ErrorCode.CommercetoolsError;
    httpErrorStatus = 404;
  } else if (status === 409 || firstCode === 'ConcurrentModification') {
    code = ErrorCode.ConcurrentModification;
    httpErrorStatus = 409;
  }

  return new ConnectorError({
    code,
    message: opts.message ?? sdkError.body?.message ?? sdkError.message ?? 'commercetools request failed',
    httpErrorStatus,
    fields: opts.fields ?? sdkError.body?.errors,
  });
};
