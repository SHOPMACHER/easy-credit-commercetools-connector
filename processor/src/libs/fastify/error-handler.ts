import { FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';

import { FastifySchemaValidationError } from 'fastify/types/schema';
import { log } from '../logger';
import {
  ErrorAuthErrorResponse,
  ErrorGeneral,
  ErrorInvalidField,
  ErrorInvalidJsonInput,
  ErrorRequiredField,
  Errorx,
  MultiErrorx,
} from '@commercetools/connect-payments-sdk';
import { TAuthErrorResponse, TErrorObject, TErrorResponse } from './dtos/error.dto';

function isFastifyValidationError(error: Error): error is FastifyError {
  return (error as unknown as FastifyError).validation != undefined;
}

export const errorHandler = (error: Error, req: FastifyRequest, reply: FastifyReply) => {
  if (isFastifyValidationError(error) && error.validation) {
    return handleErrors(
      transformValidationErrors(error.validation, getValidatedInput(error, req), error.validationContext),
      reply,
    );
  } else if (error instanceof ErrorAuthErrorResponse) {
    return handleAuthError(error, reply);
  } else if (error instanceof Errorx) {
    return handleErrors([error], reply);
  } else if (error instanceof MultiErrorx) {
    return handleErrors(error.errors, reply);
  }

  // If it isn't any of the cases above (for example a normal Error is thrown) then fallback to a general 500 internal server error
  return handleErrors([new ErrorGeneral('Internal server error.', { cause: error, skipLog: false })], reply);
};

const handleAuthError = (error: ErrorAuthErrorResponse, reply: FastifyReply) => {
  // The SDK scope check throws the same 401 invalid_token as a bad token. Only the scope check sets
  // validAuthorities, so a valid token without the scope gets 403 insufficient_scope (RFC 6750, section 3.1).
  if ((error.fields as { validAuthorities?: string[] } | undefined)?.validAuthorities) {
    error.code = 'insufficient_scope';
    error.httpErrorStatus = 403;
  }

  const transformedErrors: TErrorObject[] = transformErrorxToHTTPModel([error]);

  const response: TAuthErrorResponse = {
    message: error.message,
    statusCode: error.httpErrorStatus,
    errors: transformedErrors,
    error: transformedErrors[0].code,
    error_description: transformedErrors[0].message,
  };

  return reply.code(error.httpErrorStatus).send(response);
};

const handleErrors = (errorxList: Errorx[], reply: FastifyReply) => {
  const transformedErrors: TErrorObject[] = transformErrorxToHTTPModel(errorxList);

  // Based on CoCo specs, the root level message attribute is always set to the values from the first error. MultiErrorx enforces the same HTTP status code.
  const response: TErrorResponse = {
    message: errorxList[0].message,
    statusCode: errorxList[0].httpErrorStatus,
    errors: transformedErrors,
  };

  const { retryAfterSeconds } = (errorxList[0].privateFields ?? {}) as { retryAfterSeconds?: number };
  if (retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(retryAfterSeconds));
  }

  return reply.code(errorxList[0].httpErrorStatus).send(response);
};

const transformErrorxToHTTPModel = (errors: Errorx[]): TErrorObject[] => {
  const errorObjectList: TErrorObject[] = [];

  for (const err of errors) {
    if (err.skipLog) {
      log.debug(err.message, err);
    } else {
      log.error(err.message, err);
    }

    const tErrObj: TErrorObject = {
      code: err.code,
      message: err.message,
      ...(err.fields ? { fields: err.fields } : {}), // Add any additional field to the response object (which will differ per type of error)
    };

    errorObjectList.push(tErrObj);
  }

  return errorObjectList;
};

const getValidatedInput = (error: FastifyError, req: FastifyRequest): unknown => {
  switch (error.validationContext) {
    case 'querystring':
      return req.query;
    case 'params':
      return req.params;
    case 'headers':
      return req.headers;
    default:
      return req.body;
  }
};

const transformValidationErrors = (
  errors: FastifySchemaValidationError[],
  input: unknown,
  context?: string,
): Errorx[] => {
  const errorxList: Errorx[] = [];

  for (const err of errors) {
    switch (err.keyword) {
      case 'required':
        errorxList.push(new ErrorRequiredField(err.params.missingProperty as string));
        break;
      case 'enum':
        errorxList.push(
          new ErrorInvalidField(
            getKeys(err.instancePath).join('.'),
            getPropertyFromPath(err.instancePath, input),
            err.params.allowedValues as string,
          ),
        );
        break;
    }
  }

  // Unmapped errors: query and path parameters are not JSON, so report the field instead of InvalidJsonInput.
  if (errorxList.length === 0) {
    const field = errors.find((err) => err.instancePath)?.instancePath;
    errorxList.push(
      context && context !== 'body' && field
        ? new ErrorInvalidField(getKeys(field).join('.'), String(getPropertyFromPath(field, input)), '')
        : new ErrorInvalidJsonInput(),
    );
  }

  return errorxList;
};

const getKeys = (path: string) => path.replace(/^\//, '').split('/');

const getPropertyFromPath = (path: string, obj: any): any => {
  const keys = getKeys(path);
  let value = obj;
  for (const key of keys) {
    value = value?.[key];
  }
  return value;
};
