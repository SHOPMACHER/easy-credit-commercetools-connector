import fastify from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { extensionRoute } from '../../src/routes/extension.route';
import { handleOrderShipped } from '../../src/services/orderShipped.service';
import { getExtensionSecret } from '../../src/utils/extension.utils';
import { addErrorCodeCheck } from '../helpers/error-code.hook';
import { errorHandler } from '../../src/libs/fastify/error-handler';
import { log } from '../../src/libs/logger';

jest.mock('../../src/services/orderShipped.service');
jest.mock('../../src/libs/logger');

type AnyFn = (...args: any[]) => any;
const handler = handleOrderShipped as unknown as jest.Mock<AnyFn>;

const FAILED_ACTION = { action: 'changePaymentState', paymentState: 'Failed' };
const order = { id: 'order-1', version: 5, shipmentState: 'Shipped' };
const body = (overrides: object = {}) => ({
  action: 'Update',
  resource: { typeId: 'order', id: 'order-1', obj: order },
  ...overrides,
});

describe('extensionRoute', () => {
  const app = fastify({ logger: false });
  addErrorCodeCheck(app);
  const originalTrigger = process.env.CAPTURE_TRIGGER;

  // null leaves the header out.
  const send = (payload: object, authorization: string | null = `Bearer ${getExtensionSecret()}`) =>
    app.inject({
      method: 'POST',
      url: '/extensions/order-shipped',
      payload,
      headers: { 'content-type': 'application/json', ...(authorization !== null && { authorization }) },
    });

  beforeAll(async () => {
    app.setErrorHandler(errorHandler);
    await app.register(extensionRoute, { prefix: '/extensions' });
    await app.ready();
  });

  beforeEach(() => {
    process.env.CAPTURE_TRIGGER = 'CT_SHIPMENT_STATE';
    handler.mockResolvedValue({ captureFailed: false });
  });

  afterEach(() => {
    jest.resetAllMocks();
    jest.useRealTimers();
    process.env.CAPTURE_TRIGGER = originalTrigger;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['missing', null],
    ['wrong', `Bearer ${'0'.repeat(64)}`],
  ])('should answer 401 for a %s authorization header', async (_, authorization) => {
    const response = await send(body(), authorization);

    expect(response.statusCode).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it('should answer 401 before it reads the body', async () => {
    const tooLarge = { ...order, lineItems: [{ name: 'x'.repeat(21 * 1024 * 1024) }] };

    const response = await send(body({ resource: { typeId: 'order', id: 'order-1', obj: tooLarge } }), null);

    expect(response.statusCode).toBe(401);
  });

  it('should not capture when CAPTURE_TRIGGER is API', async () => {
    process.env.CAPTURE_TRIGGER = 'API';

    const response = await send(body());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [] });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ['a create', { action: 'Create' }],
    ['another resource', { resource: { typeId: 'cart', id: 'cart-1', obj: {} } }],
  ])('should ignore %s', async (_, overrides) => {
    const response = await send(body(overrides));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [] });
    expect(handler).not.toHaveBeenCalled();
  });

  it('should capture and answer without actions', async () => {
    const response = await send(body());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [] });
    expect(handler).toHaveBeenCalledWith(order);
  });

  it('should accept an order larger than the default body limit of 1 MB', async () => {
    const bigOrder = { ...order, lineItems: [{ name: 'x'.repeat(2 * 1024 * 1024) }] };

    const response = await send(body({ resource: { typeId: 'order', id: 'order-1', obj: bigOrder } }));

    expect(response.statusCode).toBe(200);
    expect(handler).toHaveBeenCalled();
  });

  it('should set the payment state to Failed after a failed capture', async () => {
    handler.mockResolvedValue({ captureFailed: true });

    const response = await send(body());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [FAILED_ACTION] });
  });

  it('should set Failed and log when the capture throws unexpectedly', async () => {
    handler.mockRejectedValue(new Error('boom'));

    const response = await send(body());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [FAILED_ACTION] });
    expect(log.error).toHaveBeenCalled();
  });

  it('should answer without actions when the capture outlasts the budget', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    handler.mockReturnValue(new Promise(() => {}));

    let settled = false;
    const pending = send(body()).finally(() => {
      settled = true;
    });
    // The route sets its timer only after the request is parsed, so advance in steps.
    let elapsed = 0;
    while (!settled && elapsed < 10000) {
      await jest.advanceTimersByTimeAsync(500);
      elapsed += 500;
    }
    const response = await pending;

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actions: [] });
    expect(elapsed).toBeGreaterThanOrEqual(7000);
    expect(log.warn).toHaveBeenCalled();
  });
});
