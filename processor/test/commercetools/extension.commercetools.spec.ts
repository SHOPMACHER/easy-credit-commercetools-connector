import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createApiRoot } from '../../src/client/create.client';
import { log } from '../../src/libs/logger';
import {
  deleteOrderShippedExtension,
  upsertOrderShippedExtension,
} from '../../src/commercetools/extension.commercetools';

jest.mock('../../src/client/create.client');
jest.mock('../../src/libs/logger');

const URL = 'https://connector.example.com/extensions/order-shipped';
const HEADER = 'Bearer secret';

const destination = {
  type: 'HTTP',
  url: URL,
  authentication: { type: 'AuthorizationHeader', headerValue: HEADER },
};
const triggers = [
  {
    resourceTypeId: 'order',
    actions: ['Update'],
    condition: 'shipmentState is defined and shipmentState = "Shipped" and shipmentState has changed',
  },
];

const setup = ({ getResult, deleteResult }: { getResult: Promise<unknown>; deleteResult?: Promise<unknown> }) => {
  const create = jest.fn(() => ({ execute: () => Promise.resolve({}) }));
  const update = jest.fn(() => ({ execute: () => Promise.resolve({}) }));
  const remove = jest.fn(() => ({ execute: () => deleteResult ?? Promise.resolve({}) }));
  const withKey = jest.fn(() => ({
    get: () => ({ execute: () => getResult }),
    post: update,
    delete: remove,
  }));
  (createApiRoot as jest.Mock).mockReturnValue({ extensions: () => ({ post: create, withKey }) });
  return { create, update, remove, withKey };
};

const notFound = () => Promise.reject({ statusCode: 404 });

describe('extension.commercetools', () => {
  const originalTrigger = process.env.CAPTURE_TRIGGER;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.CAPTURE_TRIGGER;
  });

  afterEach(() => {
    process.env.CAPTURE_TRIGGER = originalTrigger;
  });

  describe('upsertOrderShippedExtension', () => {
    it('should create the extension when none has the key', async () => {
      const { create, update } = setup({ getResult: notFound() });

      await upsertOrderShippedExtension(URL, HEADER);

      expect(create).toHaveBeenCalledWith({
        body: {
          key: 'easycredit-order-shipped-capture',
          destination,
          triggers,
          timeoutInMs: 10000,
          expansionPaths: ['paymentInfo.payments[*]'],
        },
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('should update an existing extension with its version', async () => {
      const { create, update, withKey } = setup({ getResult: Promise.resolve({ body: { version: 7 } }) });

      await upsertOrderShippedExtension(URL, HEADER);

      expect(withKey).toHaveBeenCalledWith({ key: 'easycredit-order-shipped-capture' });
      expect(update).toHaveBeenCalledWith({
        body: {
          version: 7,
          actions: [
            { action: 'changeDestination', destination },
            { action: 'changeTriggers', triggers },
            { action: 'setTimeoutInMs', timeoutInMs: 10000 },
            { action: 'setExpansionPaths', expansionPaths: ['paymentInfo.payments[*]'] },
          ],
        },
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('should reject when the lookup fails for another reason', async () => {
      setup({ getResult: Promise.reject({ statusCode: 403 }) });

      await expect(upsertOrderShippedExtension(URL, HEADER)).rejects.toEqual({ statusCode: 403 });
    });
  });

  describe('deleteOrderShippedExtension', () => {
    it('should delete an existing extension with its version', async () => {
      const { remove } = setup({ getResult: Promise.resolve({ body: { version: 3 } }) });

      await deleteOrderShippedExtension();

      expect(remove).toHaveBeenCalledWith({ queryArgs: { version: 3 } });
    });

    it.each([404, 403])('should resolve when the lookup answers %s with CAPTURE_TRIGGER=API', async (statusCode) => {
      const { remove } = setup({ getResult: Promise.reject({ statusCode }) });

      await expect(deleteOrderShippedExtension()).resolves.toBeUndefined();

      expect(remove).not.toHaveBeenCalled();
      expect(log.info).toHaveBeenCalled();
    });

    it('should reject a 403 lookup with CAPTURE_TRIGGER=CT_SHIPMENT_STATE, as the extension likely exists', async () => {
      process.env.CAPTURE_TRIGGER = 'CT_SHIPMENT_STATE';
      setup({ getResult: Promise.reject({ statusCode: 403 }) });

      await expect(deleteOrderShippedExtension()).rejects.toEqual({ statusCode: 403 });
    });

    it('should resolve when the extension is gone at delete time', async () => {
      setup({
        getResult: Promise.resolve({ body: { version: 3 } }),
        deleteResult: Promise.reject({ statusCode: 404 }),
      });

      await expect(deleteOrderShippedExtension()).resolves.toBeUndefined();
    });

    it('should reject when a found extension cannot be deleted', async () => {
      setup({
        getResult: Promise.resolve({ body: { version: 3 } }),
        deleteResult: Promise.reject({ statusCode: 403 }),
      });

      await expect(deleteOrderShippedExtension()).rejects.toEqual({ statusCode: 403 });
    });

    it('should reject on other errors', async () => {
      setup({ getResult: Promise.reject({ statusCode: 500 }) });

      await expect(deleteOrderShippedExtension()).rejects.toEqual({ statusCode: 500 });
    });
  });
});
