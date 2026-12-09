import { describe, expect, it } from '@jest/globals';
import { setupFastify } from '../../../src/server/server';

describe('extension plugin', () => {
  it('should mount the order shipped extension route', async () => {
    const server = await setupFastify();

    const response = await server.inject({ method: 'POST', url: '/extensions/order-shipped', payload: {} });

    expect(response.statusCode).toBe(401);
    await server.close();
  });
});
