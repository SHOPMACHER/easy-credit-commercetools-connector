import autoLoad from '@fastify/autoload';
import cors from '@fastify/cors';
import fastifyFormBody from '@fastify/formbody';
import Fastify from 'fastify';
import { join } from 'path';
import { requestContextPlugin } from '../libs/fastify/context/context';
import { ConnectorError } from '../libs/fastify/connector-error';
import { errorHandler } from '../libs/fastify/error-handler';
import { ErrorCode } from '../utils/constant.utils';
import { parse as queryStringParse } from 'node:querystring';

/**
 * Setup Fastify server instance
 * @returns
 */
export const setupFastify = async () => {
  // Create fastify server instance
  const server = Fastify({
    routerOptions: {
      querystringParser: (str) => queryStringParse(str),
    },
  });

  // Setup error handler
  server.setErrorHandler(errorHandler);

  // Unknown routes get the same error body as every other error. Logged at debug only: scanners hit the public URL.
  server.setNotFoundHandler((req, reply) =>
    errorHandler(
      new ConnectorError({
        code: ErrorCode.RouteNotFound,
        message: 'Route not found',
        httpErrorStatus: 404,
        skipLog: true,
      }),
      req,
      reply,
    ),
  );

  // Enable CORS
  await server.register(cors, {
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID', 'X-Request-ID', 'X-Session-ID'],
    origin: '*',
    // Seconds browsers may cache the preflight. Chrome caps it at 7200.
    maxAge: 7200,
  });

  // Add content type parser for the content type application/x-www-form-urlencoded
  await server.register(fastifyFormBody);

  // Register context plugin
  await server.register(requestContextPlugin);

  await server.register(autoLoad, {
    dir: join(__dirname, 'plugins'),
  });

  return server;
};
