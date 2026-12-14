import { ErrorResponse } from '../libs/fastify/dtos/error.dto';
import {
  AuthorityAuthorizationHook,
  JWTAuthenticationHook,
  Oauth2AuthenticationHook,
  SessionHeaderAuthenticationHook,
} from '@commercetools/connect-payments-sdk';
import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import {
  GetPaymentMethodParamsSchema,
  GetPaymentMethodQuerySchema,
  GetPaymentMethodQuerySchemaDTO,
  GetPaymentMethodResponseSchema,
  GetPaymentMethodResponseSchemaDTO,
} from '../dtos/payments/getPaymentMethod.dto';
import {
  AuthorizePaymentBodySchema,
  AuthorizePaymentRequestSchemaDTO,
  AuthorizePaymentResponseSchema,
  AuthorizePaymentResponseSchemaDTO,
} from '../dtos/payments/authorizePayment.dto';
import {
  handleAuthorizeECPayment,
  handleCreateExpressPayment,
  handleCreatePayment,
  handleExpressPaymentMethod,
  handleExpressReturn,
  handleGetPayment,
  handlePaymentMethod,
  handleRefundPayment,
} from '../services/payment.service';
import { captureAndRecordError } from '../services/captureError.service';
import {
  GetPaymentParamsSchema,
  GetPaymentResponseSchema,
  GetPaymentResponseSchemaDTO,
} from '../dtos/payments/getPayment.dto';
import {
  CreateExpressPaymentBodySchema,
  CreateExpressPaymentRequestSchemaDTO,
  CreatePaymentBodySchema,
  CreatePaymentRequestSchemaDTO,
  CreatePaymentResponseSchema,
  CreatePaymentResponseSchemaDTO,
} from '../dtos/payments/createPayment.dto';
import {
  CapturePaymentBodySchema,
  CapturePaymentRequestSchemaDTO,
  CapturePaymentResponseSchema,
  CapturePaymentResponseSchemaDTO,
} from '../dtos/payments/capturePayment.dto';
import {
  RefundPaymentBodySchema,
  RefundPaymentRequestSchemaDTO,
  RefundPaymentResponseSchema,
  RefundPaymentResponseSchemaDTO,
} from '../dtos/payments/refundPayment.dto';
import { getCartIdFromContext } from '../libs/fastify/context/context';
import { PAYMENT_MODIFICATION_SCOPES } from '../utils/constant.utils';

type PaymentRouteOptions = {
  sessionHeaderAuthHook: SessionHeaderAuthenticationHook;
  oauth2AuthHook: Oauth2AuthenticationHook;
  jwtAuthHook: JWTAuthenticationHook;
  authorizationHook: AuthorityAuthorizationHook;
};

export const paymentsRoute = async (fastify: FastifyInstance, opts: FastifyPluginOptions & PaymentRouteOptions) => {
  fastify.get<{
    Reply: GetPaymentMethodResponseSchemaDTO;
    Params: { cartId: string };
    Querystring: GetPaymentMethodQuerySchemaDTO;
  }>(
    '/payment-method/:cartId',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        params: GetPaymentMethodParamsSchema,
        querystring: GetPaymentMethodQuerySchema,
        response: {
          200: GetPaymentMethodResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { cartId } = request.params;
      const { paymentType } = request.query;

      const method = await handlePaymentMethod(cartId, paymentType, { sessionCartId: getCartIdFromContext() });

      reply.code(200).send(method);
    },
  );

  fastify.get<{
    Reply: GetPaymentMethodResponseSchemaDTO;
    Querystring: GetPaymentMethodQuerySchemaDTO;
  }>(
    '/express/payment-method',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        querystring: GetPaymentMethodQuerySchema,
        response: {
          200: GetPaymentMethodResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const method = await handleExpressPaymentMethod(getCartIdFromContext(), request.query.paymentType);

      reply.code(200).send(method);
    },
  );

  fastify.post<{ Body: CreatePaymentRequestSchemaDTO; Reply: CreatePaymentResponseSchemaDTO }>(
    '/',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        body: CreatePaymentBodySchema,
        response: {
          201: CreatePaymentResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { cartId, redirectLinks, customerRelationship, paymentType } = request.body;

      const response = await handleCreatePayment(
        cartId,
        redirectLinks,
        customerRelationship,
        paymentType,
        getCartIdFromContext(),
      );

      reply.code(201).send(response);
    },
  );

  fastify.post<{ Body: CreateExpressPaymentRequestSchemaDTO; Reply: CreatePaymentResponseSchemaDTO }>(
    '/express',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        body: CreateExpressPaymentBodySchema,
        response: {
          201: CreatePaymentResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { redirectLinks, paymentType } = request.body;

      const response = await handleCreateExpressPayment(getCartIdFromContext(), redirectLinks, paymentType);

      reply.code(201).send(response);
    },
  );

  // The request has no body, but storefront clients often still send a JSON content type; scoped to this route only.
  await fastify.register(async (scoped) => {
    const parseJson = fastify.getDefaultJsonParser('error', 'error');
    scoped.removeContentTypeParser('application/json');
    scoped.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
      body === '' ? done(null, undefined) : parseJson(request, body.toString(), done),
    );

    scoped.post<{ Params: { paymentId: string }; Reply: GetPaymentResponseSchemaDTO }>(
      '/express/:paymentId/return',
      {
        preHandler: [opts.sessionHeaderAuthHook.authenticate()],
        schema: {
          params: GetPaymentParamsSchema,
          response: {
            200: GetPaymentResponseSchema,
            400: ErrorResponse,
          },
        },
      },
      async (request, reply) => {
        const response = await handleExpressReturn(getCartIdFromContext(), request.params.paymentId);

        reply.code(200).send(response);
      },
    );
  });

  fastify.get<{ Params: { paymentId: string }; Reply: GetPaymentResponseSchemaDTO }>(
    '/:paymentId',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        params: GetPaymentParamsSchema,
        response: {
          200: GetPaymentResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { paymentId } = request.params;

      const response = await handleGetPayment(paymentId);

      reply.code(200).send(response);
    },
  );

  fastify.post<{
    Params: { paymentId: string };
    Body: AuthorizePaymentRequestSchemaDTO;
    Reply: AuthorizePaymentResponseSchemaDTO;
  }>(
    '/:paymentId/authorize',
    {
      preHandler: [opts.oauth2AuthHook.authenticate()],
      schema: {
        body: AuthorizePaymentBodySchema,
        response: {
          204: AuthorizePaymentResponseSchema,
          400: ErrorResponse,
          504: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { paymentId } = request.params;
      const { waitForAuthorization } = request.body ?? {};

      await handleAuthorizeECPayment(paymentId, waitForAuthorization);

      reply.code(204).send();
    },
  );

  fastify.post<{
    Params: { paymentId: string };
    Body: CapturePaymentRequestSchemaDTO;
    Reply: CapturePaymentResponseSchemaDTO;
  }>(
    '/:paymentId/capture',
    {
      preHandler: [
        opts.oauth2AuthHook.authenticate(),
        opts.authorizationHook.authorize(...PAYMENT_MODIFICATION_SCOPES),
      ],
      schema: {
        body: CapturePaymentBodySchema,
        response: {
          204: CapturePaymentResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { paymentId } = request.params;
      const { trackingNumber } = request.body;

      await captureAndRecordError(paymentId, trackingNumber);

      reply.code(204).send();
    },
  );

  fastify.post<{
    Params: { paymentId: string };
    Body: RefundPaymentRequestSchemaDTO;
    Reply: RefundPaymentResponseSchemaDTO;
  }>(
    '/:paymentId/refund',
    {
      preHandler: [
        opts.oauth2AuthHook.authenticate(),
        opts.authorizationHook.authorize(...PAYMENT_MODIFICATION_SCOPES),
      ],
      schema: {
        body: RefundPaymentBodySchema,
        response: {
          202: RefundPaymentResponseSchema,
          400: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { paymentId } = request.params;
      const { amount } = request.body;

      const response = await handleRefundPayment(paymentId, amount);

      reply.code(202).send(response);
    },
  );
};
