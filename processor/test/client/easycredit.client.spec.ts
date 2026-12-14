/* eslint-disable no-global-assign */
import { initEasyCreditClient } from '../../src/client/easycredit.client';
import { ECOutcomeUnknownError } from '../../src/client/easycredit.errors';
import { EASYCREDIT_BASE_API_URL, EASYCREDIT_PARTNER_BASE_API_URL } from '../../src/utils/constant.utils';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { ECTransaction } from '../../src/types/payment.types';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { log } from '../../src/libs/logger';

// @ts-expect-error: Mock fetch globally
fetch = jest.fn() as jest.Mock;

// Mock the configuration
jest.mock('../../src/utils/config.utils', () => ({
  readConfiguration: jest.fn().mockReturnValue({
    easyCredit: {
      webShopId: 'mock-webshop-id',
      apiPassword: 'mock-api-password',
    },
  }),
}));

describe('initEasyCreditClient', () => {
  let easyCreditClient: ReturnType<typeof initEasyCreditClient>;

  beforeEach(() => {
    easyCreditClient = initEasyCreditClient(); // Initialize the client
    jest.clearAllMocks();
  });

  describe('integrationCheck', () => {
    it('should make a POST request and return the response', async () => {
      const mockResponse = true;
      const payload = { test: 'data' };

      // Mock successful fetch response
      // @ts-expect-error mocked
      (fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        // @ts-expect-error mocked
        json: jest.fn().mockResolvedValueOnce(mockResponse),
      });

      const result = await easyCreditClient.integrationCheck(payload);

      expect(fetch).toHaveBeenCalledWith(`${EASYCREDIT_BASE_API_URL}/payment/v3/webshop/integrationcheck`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
        },
        body: JSON.stringify(payload),
      });

      expect(result).toEqual(mockResponse);
    });
  });

  describe('createPayment', () => {
    const payload: ECTransaction = {
      customer: {
        firstName: '',
        lastName: '',
      },
      redirectLinks: {
        urlSuccess: '',
        urlCancellation: '',
        urlDenial: '',
        urlAuthorizationCallback: '',
      },
      orderDetails: {
        orderValue: 250,
        orderId: 'test',
        numberOfProductsInShoppingCart: 1,
        withoutFlexprice: true,
        invoiceAddress: {
          address: '',
          additionalAddressInformation: '',
          zip: '',
          city: '',
          country: '',
          firstName: '',
          lastName: '',
        },
        shippingAddress: {
          address: '',
          additionalAddressInformation: '',
          zip: '',
          city: '',
          country: '',
          firstName: '',
          lastName: '',
        },
        shoppingCartInformation: [],
      },
    };

    it('should make a POST request and return the payment response', async () => {
      const mockResponse = { paymentStatus: 'SUCCESS' };

      // Mock successful fetch response
      // @ts-expect-error mocked
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        // @ts-expect-error mocked
        json: jest.fn().mockResolvedValueOnce(mockResponse),
      });

      const result = await easyCreditClient.createPayment(payload);

      expect(global.fetch).toHaveBeenCalledWith(`${EASYCREDIT_BASE_API_URL}/payment/v3/transaction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
        },
        body: JSON.stringify(payload),
      });

      expect(result).toEqual(mockResponse);
    });

    it('should throw Errorx when fetch response is not ok', async () => {
      const mockErrorResponse = {
        title: 'Payment Error',
        violations: [{ field: 'amount', message: 'Invalid amount' }],
      };

      // Mock failed fetch response
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: false,
          // @ts-expect-error mocked
          json: jest.fn().mockResolvedValueOnce(mockErrorResponse),
        }),
      );

      // Expect Errorx to be thrown
      await expect(easyCreditClient.createPayment(payload)).rejects.toThrowError(Errorx);

      try {
        await easyCreditClient.createPayment(payload);
      } catch (error: any) {
        expect(error).toBeInstanceOf(Errorx);
        expect(error.code).toBe('TransactionCreationFailed');
        expect(error.message).toBe(mockErrorResponse.title);
        expect(error.fields).toEqual({ title: mockErrorResponse.title, violations: mockErrorResponse.violations });
      }
    });
  });

  describe('authorizePayment', () => {
    it('should make a POST request and return the authorization response', async () => {
      const mockResponse = true;
      const technicalTransactionId = '12345';
      const orderId = '54321';

      // Mock successful fetch response
      // @ts-expect-error mocked
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        // @ts-expect-error mocked
        json: jest.fn().mockResolvedValueOnce(mockResponse),
        status: 202,
      });

      const result = await easyCreditClient.authorizePayment(technicalTransactionId, orderId);

      expect(global.fetch).toHaveBeenCalledWith(
        `${EASYCREDIT_BASE_API_URL}/payment/v3/transaction/${technicalTransactionId}/authorization`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
          },
          body: JSON.stringify({ orderId }),
        },
      );

      expect(result).toEqual(mockResponse);
    });
  });

  describe('authorizePayment errors and signal', () => {
    it('should resolve true only on 202', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 202 }));

      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).resolves.toBe(true);
    });

    it('should throw an Errorx keeping status and title on a 400', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(
        new Response(JSON.stringify({ title: 'Transaction not authorizable', violations: [{ field: 'a' }] }), {
          status: 400,
        }),
      );

      const promise = easyCreditClient.authorizePayment('tech123', 'pay1');
      await expect(promise).rejects.toBeInstanceOf(Errorx);
      jest
        .mocked(fetch)
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ title: 'Transaction not authorizable' }), { status: 400 }),
        );
      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).rejects.toMatchObject({
        code: 'AuthorizationFailed',
        message: 'Transaction not authorizable',
        httpErrorStatus: 400,
        fields: { title: 'Transaction not authorizable' },
      });
    });

    it.each([
      ['empty title', { title: '' }],
      ['missing title', {}],
      ['whitespace title', { title: '  ' }],
    ])('should use AuthorizationFailed on a 4xx with %s', async (_name, body) => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 409 }));

      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).rejects.toMatchObject({
        code: 'AuthorizationFailed',
        message: 'Authorization failed',
        httpErrorStatus: 409,
      });
    });

    it('should use AuthorizationFailed on a non-JSON 4xx body', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response('<html></html>', { status: 403 }));

      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).rejects.toMatchObject({
        code: 'AuthorizationFailed',
        httpErrorStatus: 403,
      });
    });

    it('should keep the status on a 5xx', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Boom' }), { status: 503 }));

      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).rejects.toMatchObject({
        code: 'AuthorizationFailed',
        message: 'Boom',
        httpErrorStatus: 503,
      });
    });

    it.each([200, 204])(
      'should map a %s response to AuthorizationFailed with 502, never a 2xx error',
      async (status) => {
        jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }));

        const promise = easyCreditClient.authorizePayment('tech123', 'pay1');
        await expect(promise).rejects.toBeInstanceOf(Errorx);
        await expect(promise).rejects.toMatchObject({ code: 'AuthorizationFailed', httpErrorStatus: 502 });
      },
    );

    it('should map a network error to AuthorizationFailed with 502', async () => {
      jest.mocked(fetch).mockRejectedValueOnce(new TypeError('fetch failed'));

      const promise = easyCreditClient.authorizePayment('tech123', 'pay1');
      await expect(promise).rejects.toBeInstanceOf(Errorx);
      await expect(promise).rejects.toMatchObject({ code: 'AuthorizationFailed', httpErrorStatus: 502 });
    });

    it.each(['AbortError', 'TimeoutError'])('should map a %s to AuthorizationFailed with 504', async (name) => {
      jest.mocked(fetch).mockRejectedValueOnce(new DOMException('aborted', name));

      await expect(easyCreditClient.authorizePayment('tech123', 'pay1')).rejects.toMatchObject({
        code: 'AuthorizationFailed',
        httpErrorStatus: 504,
      });
    });

    it('should forward the signal to fetch', async () => {
      const signal = new AbortController().signal;
      jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 202 }));

      await easyCreditClient.authorizePayment('tech123', 'pay1', signal);

      expect(fetch).toHaveBeenCalledWith(
        `${EASYCREDIT_BASE_API_URL}/payment/v3/transaction/tech123/authorization`,
        expect.objectContaining({ signal }),
      );
    });
  });

  describe('getPayment signal', () => {
    it('should forward the signal to fetch', async () => {
      const signal = new AbortController().signal;
      jest.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));

      await easyCreditClient.getPayment('tech123', signal);

      expect(fetch).toHaveBeenCalledWith(
        `${EASYCREDIT_BASE_API_URL}/payment/v3/transaction/tech123`,
        expect.objectContaining({ method: 'GET', signal }),
      );
    });
  });

  describe('updatePayment', () => {
    const payload = {
      orderValue: 504.95,
      numberOfProductsInShoppingCart: 1,
      shoppingCartInformation: [{ productName: 'Stuhl', quantity: 1, price: 500 }],
    };

    it('should PATCH the transaction and return the summary', async () => {
      const summary = { orderValue: 504.95, interest: 13.1, decisionOutcome: 'POSITIVE' };
      // @ts-expect-error mocked
      jest.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => summary });
      const signal = AbortSignal.timeout(1000);

      const result = await easyCreditClient.updatePayment('tech123', payload, signal);

      expect(fetch).toHaveBeenCalledWith(`${EASYCREDIT_BASE_API_URL}/payment/v3/transaction/tech123`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
        },
        body: JSON.stringify(payload),
        signal,
      });
      expect(result).toEqual(summary);
    });

    it('should send a default timeout signal', async () => {
      // @ts-expect-error mocked
      jest.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({}) });

      await easyCreditClient.updatePayment('tech123', payload);

      expect(jest.mocked(fetch).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }));
    });

    it('should pass a rejection on with the easyCredit status', async () => {
      jest.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ title: 'Validation failed', violations: [{ field: 'orderValue', message: 'invalid' }] }),
      } as unknown as Response);

      const promise = easyCreditClient.updatePayment('tech123', payload);

      await expect(promise).rejects.toMatchObject({
        code: 'TransactionUpdateFailed',
        message: 'Validation failed',
        httpErrorStatus: 400,
      });
      await expect(promise).rejects.not.toBeInstanceOf(ECOutcomeUnknownError);
    });

    it.each([
      ['a timeout', new DOMException('timed out', 'TimeoutError'), 504],
      ['a network error', new TypeError('fetch failed'), 502],
    ])('should map %s to an unknown outcome', async (_case, error, status) => {
      const logSpy = jest.spyOn(log, 'error').mockImplementation(() => log);
      jest.mocked(fetch).mockRejectedValueOnce(error);

      const promise = easyCreditClient.updatePayment('tech123', payload);

      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code: 'TransactionUpdateFailed', httpErrorStatus: status });
      logSpy.mockRestore();
    });

    it.each([500, 502, 503, 504])('should map an easyCredit or gateway %s to an unknown outcome', async (status) => {
      const logSpy = jest.spyOn(log, 'error').mockImplementation(() => log);
      jest.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status,
        json: async () => ({ title: 'Gateway Timeout' }),
      } as unknown as Response);

      const promise = easyCreditClient.updatePayment('tech123', payload);

      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code: 'TransactionUpdateFailed', httpErrorStatus: 502 });
      logSpy.mockRestore();
    });

    it.each([
      ['a truncated body', new SyntaxError('Unexpected end of JSON input'), 502],
      ['a timeout while reading the body', new DOMException('timed out', 'TimeoutError'), 504],
    ])('should map %s of a 200 to an unknown outcome', async (_case, error, status) => {
      const logSpy = jest.spyOn(log, 'error').mockImplementation(() => log);
      jest.mocked(fetch).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw error;
        },
      } as unknown as Response);

      const promise = easyCreditClient.updatePayment('tech123', payload);

      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code: 'TransactionUpdateFailed', httpErrorStatus: status });
      logSpy.mockRestore();
    });
  });

  describe('getPayment', () => {
    it('should make a GET request and return the payment response', async () => {
      const mockResponse = { paymentStatus: 'SUCCESS' };
      const technicalTransactionId = '12345';

      // Mock successful fetch response
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: true,
          // @ts-expect-error mocked
          json: jest.fn().mockResolvedValueOnce(mockResponse),
        }),
      );

      const result = await easyCreditClient.getPayment(technicalTransactionId);

      expect(global.fetch).toHaveBeenCalledWith(
        `${EASYCREDIT_BASE_API_URL}/payment/v3/transaction/${technicalTransactionId}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
          },
        },
      );

      expect(result).toEqual(mockResponse);
    });

    it('should throw Errorx when fetch response is not ok', async () => {
      const mockErrorResponse = {
        title: 'Transaction Error',
        violations: [{ field: 'transaction', message: 'Invalid transaction' }],
      };
      const technicalTransactionId = '12345';

      // Mock failed fetch response
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: false,
          // @ts-expect-error mocked
          json: jest.fn().mockResolvedValueOnce(mockErrorResponse),
        }),
      );

      // Expect Errorx to be thrown
      await expect(easyCreditClient.getPayment(technicalTransactionId)).rejects.toThrowError(Errorx);

      try {
        await easyCreditClient.getPayment(technicalTransactionId);
      } catch (error: any) {
        expect(error).toBeInstanceOf(Errorx);
        expect(error.code).toBe('TransactionLookupFailed');
        expect(error.message).toBe(mockErrorResponse.title);
        expect(error.fields).toEqual({ title: mockErrorResponse.title, violations: mockErrorResponse.violations });
      }
    });
  });

  describe.each([
    {
      name: 'capturePayment',
      call: (client: ReturnType<typeof initEasyCreditClient>) => client.capturePayment('TX1234', 'pay1', 'track1'),
      url: `${EASYCREDIT_PARTNER_BASE_API_URL}/merchant/v3/transaction/TX1234/capture`,
      body: { orderId: 'pay1', trackingNumber: 'track1' },
      code: 'CaptureFailed',
      message: 'Capture failed',
    },
    {
      name: 'refundPayment',
      call: (client: ReturnType<typeof initEasyCreditClient>) =>
        client.refundPayment('TX1234', { value: 100, bookingId: '123-abc' }),
      url: `${EASYCREDIT_PARTNER_BASE_API_URL}/merchant/v3/transaction/TX1234/refund`,
      body: { value: 100, bookingId: '123-abc' },
      code: 'RefundFailed',
      message: 'Refund failed',
    },
  ])('$name', ({ call, url, body, code, message }) => {
    it('should POST to the merchant API with a timeout and resolve on 202', async () => {
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
      jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 202 }));

      await expect(call(easyCreditClient)).resolves.toBeUndefined();
      expect(fetch).toHaveBeenCalledWith(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
        },
        body: JSON.stringify(body),
        signal: expect.any(AbortSignal),
      });
      expect(timeoutSpy).toHaveBeenCalledWith(10000);
    });

    it('should throw an Errorx keeping the easyCredit status, title and violations', async () => {
      const violations = [{ field: 'value', message: 'too high' }];
      jest
        .mocked(fetch)
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ title: 'Booking not allowed', violations }), { status: 409 }),
        );

      const promise = call(easyCreditClient);
      await expect(promise).rejects.toBeInstanceOf(Errorx);
      // A 4xx is a clear rejection.
      await expect(promise).rejects.not.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({
        code,
        message: 'Booking not allowed',
        httpErrorStatus: 409,
        fields: { title: 'Booking not allowed', violations },
      });
    });

    it('should fall back to its own code on a non-JSON error body', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response('<html></html>', { status: 503 }));

      const promise = call(easyCreditClient);
      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code, message, httpErrorStatus: 503 });
    });

    it.each([200, 204])('should map a %s response to a 502, never a 2xx error', async (status) => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }));

      const promise = call(easyCreditClient);
      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code, httpErrorStatus: 502 });
    });

    it('should map a network error to a 502 with an unknown outcome', async () => {
      jest.mocked(fetch).mockRejectedValueOnce(new TypeError('fetch failed'));

      const promise = call(easyCreditClient);
      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code, message, httpErrorStatus: 502 });
      expect(log.error).toHaveBeenCalledTimes(1);
    });

    it('should map a timeout to a 504 with an unknown outcome', async () => {
      jest.mocked(fetch).mockRejectedValueOnce(new DOMException('aborted', 'TimeoutError'));

      const promise = call(easyCreditClient);
      await expect(promise).rejects.toBeInstanceOf(ECOutcomeUnknownError);
      await expect(promise).rejects.toMatchObject({ code, httpErrorStatus: 504 });
    });
  });

  describe('getWebshopInfo', () => {
    it('should fetch the webshop info with a timeout', async () => {
      const mockResponse = { billPaymentActive: true, minBillingValue: 50, maxBillingValue: 5000 };
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');

      // @ts-expect-error mocked
      (fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        // @ts-expect-error mocked
        json: jest.fn().mockResolvedValueOnce(mockResponse),
      });

      const result = await easyCreditClient.getWebshopInfo();

      expect(fetch).toHaveBeenCalledWith(`${EASYCREDIT_BASE_API_URL}/payment/v3/webshop/mock-webshop-id`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
        },
        signal: expect.any(AbortSignal),
      });
      expect(timeoutSpy).toHaveBeenCalledWith(10000);
      expect(result).toEqual(mockResponse);
    });

    it('should throw an Errorx if the response is not ok', async () => {
      // @ts-expect-error mocked
      (fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 404,
        // @ts-expect-error mocked
        json: jest.fn().mockResolvedValueOnce({ title: 'Not Found' }),
      });

      await expect(easyCreditClient.getWebshopInfo()).rejects.toThrow(Errorx);
    });

    it('should keep the status code if the error body is not JSON', async () => {
      // @ts-expect-error mocked
      (fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        // @ts-expect-error mocked
        json: jest.fn().mockRejectedValueOnce(new SyntaxError('Unexpected token <')),
      });

      await expect(easyCreditClient.getWebshopInfo()).rejects.toMatchObject({
        code: 'WebshopInfoFailed',
        httpErrorStatus: 401,
      });
    });

    it.each([401, 403, 404])('should keep status %s if the error body is null', async (status) => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response('null', { status }));

      await expect(easyCreditClient.getWebshopInfo()).rejects.toMatchObject({
        code: 'WebshopInfoFailed',
        httpErrorStatus: status,
      });
    });

    it.each([401, false, { message: 'Unauthorized' }, ['Unauthorized']])(
      'should keep an authentication error status when its title is %j',
      async (title) => {
        jest.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ title }), { status: 401 }));

        await expect(easyCreditClient.getWebshopInfo()).rejects.toMatchObject({
          code: 'WebshopInfoFailed',
          message: 'An error occurred',
          httpErrorStatus: 401,
        });
      },
    );
  });

  describe('fixed error codes', () => {
    type Client = ReturnType<typeof initEasyCreditClient>;
    const calls: Array<[string, string, (client: Client) => Promise<unknown>]> = [
      ['createPayment', 'TransactionCreationFailed', (c) => c.createPayment({} as ECTransaction)],
      ['getPayment', 'TransactionLookupFailed', (c) => c.getPayment('ID')],
      ['getMerchantTransaction', 'MerchantTransactionLookupFailed', (c) => c.getMerchantTransaction('ID')],
      ['getWebshopInfo', 'WebshopInfoFailed', (c) => c.getWebshopInfo()],
      ['integrationCheck', 'IntegrationCheckFailed', (c) => c.integrationCheck({})],
      ['updatePayment', 'TransactionUpdateFailed', (c) => c.updatePayment('ID', {} as never)],
      ['authorizePayment', 'AuthorizationFailed', (c) => c.authorizePayment('ID', 'o')],
      ['capturePayment', 'CaptureFailed', (c) => c.capturePayment('ID', 'o')],
      ['refundPayment', 'RefundFailed', (c) => c.refundPayment('ID', { value: 1, bookingId: 'b' })],
    ];

    it.each(calls)('%s answers a 400 with %s and moves title and violations to fields', async (_name, code, call) => {
      const violations = [{ field: 'decision', message: 'x' }];
      jest
        .mocked(fetch)
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ title: 'CONSTRAINT_VIOLATION', violations }), { status: 400 }),
        );

      await expect(call(easyCreditClient)).rejects.toMatchObject({
        code,
        httpErrorStatus: 400,
        message: 'CONSTRAINT_VIOLATION',
        fields: { title: 'CONSTRAINT_VIOLATION', violations },
      });
    });

    it.each(['null', '<html>'])('keeps the fixed code and sets no fields for the error body %s', async (body) => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(body, { status: 502 }));

      const error = await easyCreditClient.getPayment('ID').catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'TransactionLookupFailed', httpErrorStatus: 502 });
      expect((error as { fields?: unknown }).fields).toBeUndefined();
    });
  });

  describe('error responses of other endpoints', () => {
    it('should keep the upstream status of a non-JSON health check error', async () => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }));

      await expect(easyCreditClient.integrationCheck({ message: 'test' })).rejects.toMatchObject({
        code: 'IntegrationCheckFailed',
        message: 'An error occurred',
        httpErrorStatus: 502,
      });
    });

    it.each(['', '   '])('should fall back to the fixed code if the error title is %j', async (title) => {
      jest.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ title }), { status: 400 }));

      await expect(easyCreditClient.getPayment('tech123')).rejects.toMatchObject({
        code: 'TransactionLookupFailed',
        message: 'An error occurred',
        httpErrorStatus: 400,
      });
    });
  });

  describe('getMerchantTransaction', () => {
    it('should make a GET request and return the transaction details response', async () => {
      const transactionId = '12345';
      const mockResponse = { transactionId };

      // Mock successful fetch response
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: true,
          // @ts-expect-error mocked
          json: jest.fn().mockResolvedValueOnce(mockResponse),
        }),
      );

      const result = await easyCreditClient.getMerchantTransaction(transactionId);

      expect(global.fetch).toHaveBeenCalledWith(
        `${EASYCREDIT_PARTNER_BASE_API_URL}/merchant/v3/transaction/${transactionId}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${btoa('mock-webshop-id:mock-api-password')}`,
          },
          signal: expect.any(AbortSignal),
        },
      );

      expect(result).toEqual(mockResponse);
    });

    it('should throw Errorx when fetch response is not ok', async () => {
      const mockErrorResponse = {
        title: 'Transaction Error',
        violations: [{ field: 'transaction', message: 'Invalid transaction' }],
      };
      const transactionId = '12345';

      // Mock failed fetch response
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: false,
          // @ts-expect-error mocked
          json: jest.fn().mockResolvedValueOnce(mockErrorResponse),
        }),
      );

      // Expect Errorx to be thrown
      await expect(easyCreditClient.getMerchantTransaction(transactionId)).rejects.toThrowError(Errorx);

      try {
        await easyCreditClient.getMerchantTransaction(transactionId);
      } catch (error: any) {
        expect(error).toBeInstanceOf(Errorx);
        expect(error.code).toBe('MerchantTransactionLookupFailed');
        expect(error.message).toBe(mockErrorResponse.title);
        expect(error.fields).toEqual({ title: mockErrorResponse.title, violations: mockErrorResponse.violations });
      }
    });
  });
});
