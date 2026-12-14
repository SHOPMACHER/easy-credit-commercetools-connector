import { easyCreditRoutes } from './../../src/routes/easycreditNotification.route';
import { handleEasyCreditNotification } from './../../src/services/easycreditNotification.service';
import fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { errorHandler } from '../../src/libs/fastify/error-handler';
import { ConnectorError } from '../../src/libs/fastify/connector-error';
import { ErrorCode } from '../../src/utils/constant.utils';
import { addErrorCodeCheck } from '../helpers/error-code.hook';

// Mocks for imported service functions
jest.mock('../../src/services/easycreditNotification.service.ts', () => ({
  handleEasyCreditNotification: jest.fn(),
}));

jest.mock('../../src/libs/logger');

describe('easycreditNotificationRoutes', () => {
  const app = fastify({ logger: false });
  addErrorCodeCheck(app);

  beforeAll(async () => {
    app.setErrorHandler(errorHandler);
    await app.register(easyCreditRoutes, {
      prefix: '/easycredit-notification',
    });
  });

  afterEach(async () => {
    jest.clearAllMocks();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /easycredit-notification', () => {
    it('should return payment method config', async () => {
      const resourceId = '12345';

      // @ts-expect-error mocked
      (handleEasyCreditNotification as jest.Mock).mockResolvedValue({});

      const response = await app.inject({
        method: 'GET',
        url: `/easycredit-notification?vorgangskennung=${resourceId}`,
        headers: {
          'content-type': 'application/json',
        },
      });

      expect(response.statusCode).toBe(204);
      expect(handleEasyCreditNotification).toHaveBeenCalledWith(resourceId);
    });

    it('answers an error of the service with its code', async () => {
      (handleEasyCreditNotification as jest.Mock).mockRejectedValue(
        new ConnectorError({
          code: ErrorCode.InvalidResourceId,
          message: 'Invalid resource id',
          httpErrorStatus: 400,
        }) as never,
      );

      const response = await app.inject({ method: 'GET', url: '/easycredit-notification?vorgangskennung=bad' });

      expect(response.statusCode).toBe(400);
      expect(response.json().errors).toEqual([{ code: 'InvalidResourceId', message: 'Invalid resource id' }]);
    });
  });
});
