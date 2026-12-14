import { ConnectorError } from '../libs/fastify/connector-error';
import { Order, OrderUpdateAction } from '@commercetools/platform-sdk';
import { FastifyInstance } from 'fastify';
import { log } from '../libs/logger';
import { handleOrderShipped } from '../services/orderShipped.service';
import { isShipmentStateCaptureEnabled } from '../utils/config.utils';
import { ErrorCode, ORDER_SHIPPED_CAPTURE_BUDGET_MS } from '../utils/constant.utils';
import { isValidExtensionAuthorization } from '../utils/extension.utils';

type ExtensionInput = {
  action?: string;
  resource?: { typeId?: string; id?: string; obj?: Order };
};

const FAILED_ACTIONS: OrderUpdateAction[] = [{ action: 'changePaymentState', paymentState: 'Failed' }];

const OUT_OF_BUDGET = Symbol('outOfBudget');

const captureWithinBudget = async (order: Order, correlationId: unknown): Promise<OrderUpdateAction[]> => {
  const capture = handleOrderShipped(order).catch((error: unknown) => {
    log.error('Automatic easyCredit capture failed unexpectedly', { orderId: order.id, correlationId, error });
    return { captureFailed: true };
  });
  let timer: NodeJS.Timeout | undefined;
  const budget = new Promise<typeof OUT_OF_BUDGET>((resolve) => {
    timer = setTimeout(() => resolve(OUT_OF_BUDGET), ORDER_SHIPPED_CAPTURE_BUDGET_MS);
  });

  const result = await Promise.race([capture, budget]);
  clearTimeout(timer);

  if (result === OUT_OF_BUDGET) {
    // The capture keeps running; its Charge stays Pending until the easyCredit notification or a manual capture.
    log.warn('Automatic easyCredit capture still running, order update answered without waiting', {
      orderId: order.id,
      correlationId,
    });
    return [];
  }
  return result.captureFailed ? FAILED_ACTIONS : [];
};

// An order can reach 16 MB before the expanded payments and the envelope; Fastify's 1 MB default would block it.
const MAX_ORDER_BODY_BYTES = 20 * 1024 * 1024;

// No body schema: a validation 400 would make commercetools reject the order update.
export const extensionRoute = async (fastify: FastifyInstance) => {
  fastify.post<{ Body: ExtensionInput }>(
    '/order-shipped',
    {
      bodyLimit: MAX_ORDER_BODY_BYTES,
      // Runs before the body is read, so an unauthenticated caller cannot make the connector parse 20 MB.
      onRequest: async (request) => {
        if (!isValidExtensionAuthorization(request.headers.authorization)) {
          throw new ConnectorError({
            code: ErrorCode.Unauthorized,
            message: 'Invalid extension authorization.',
            httpErrorStatus: 401,
          });
        }
      },
    },
    async (request, reply) => {
      const { action, resource } = request.body ?? {};
      if (!isShipmentStateCaptureEnabled() || action !== 'Update' || resource?.typeId !== 'order' || !resource.obj) {
        return reply.code(200).send({ actions: [] });
      }

      const actions = await captureWithinBudget(resource.obj, request.headers['x-correlation-id']);
      return reply.code(200).send({ actions });
    },
  );
};
