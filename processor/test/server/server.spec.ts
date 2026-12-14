import { setupFastify } from '../../src/server/server';
import { log } from '../../src/libs/logger';
import { describe, expect, it, jest } from '@jest/globals';

describe('unknown route', () => {
  it('answers with 404 RouteNotFound in the normal error shape and does not log an error', async () => {
    const errorLog = jest.spyOn(log, 'error').mockImplementation(() => log);

    const res = await (await setupFastify()).inject({ method: 'GET', url: '/does-not-exist' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      statusCode: 404,
      message: 'Route not found',
      errors: [{ code: 'RouteNotFound', message: 'Route not found' }],
    });
    expect(errorLog).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });
});

describe('CORS', () => {
  it('lets browsers cache the preflight', async () => {
    const server = await setupFastify();

    const response = await server.inject({
      method: 'OPTIONS',
      url: '/operations/widget-enabled',
      headers: {
        origin: 'https://shop.example',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'content-type,x-session-id',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-max-age']).toBe('7200');
  });

  it('still answers a CORS preflight to a real route', async () => {
    const res = await (
      await setupFastify()
    ).inject({
      method: 'OPTIONS',
      url: '/operations/widget-enabled',
      headers: { origin: 'https://shop.example', 'access-control-request-method': 'GET' },
    });

    expect(res.statusCode).toBe(204);
  });
});
