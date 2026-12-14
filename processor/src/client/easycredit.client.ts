import { readConfiguration } from '../utils/config.utils';
import {
  EASYCREDIT_BASE_API_URL,
  EASYCREDIT_PARTNER_BASE_API_URL,
  EASYCREDIT_REQUEST_TIMEOUT_MS,
  EASYCREDIT_WEBSHOP_INFO_TIMEOUT_MS,
  ErrorCode,
} from '../utils/constant.utils';
import {
  ECCreatePaymentResponse,
  ECGetMerchantTransactionResponse,
  ECGetPaymentResponse,
  ECRefundPayload,
  ECTransaction,
  ECTransactionError,
  ECTransactionSummary,
  ECTransactionUpdate,
} from '../types/payment.types';
import { Errorx } from '@commercetools/connect-payments-sdk';
import { ConnectorError } from '../libs/fastify/connector-error';
import { log } from '../libs/logger';
import { ECOutcomeUnknownError } from './easycredit.errors';

// DOMException is not always an Error instance across realms, so match on the name only.
const isAbortError = (error: unknown): boolean => {
  const name = (error as { name?: string } | null)?.name;
  return name === 'AbortError' || name === 'TimeoutError';
};

interface EasyCreditConfig {
  webShopId: string;
  apiPassword: string;
}

interface EasyCreditClient {
  integrationCheck(payload: object, customHeaders?: HeadersInit): Promise<boolean>;
  createPayment(payload: ECTransaction, customHeaders?: HeadersInit): Promise<ECCreatePaymentResponse>;
  authorizePayment(
    technicalTransactionId: string,
    orderId: string,
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<boolean>;
  capturePayment(
    transactionId: string,
    orderId: string,
    trackingNumber?: string,
    customHeaders?: HeadersInit,
  ): Promise<void>;
  getPayment(
    technicalTransactionId: string,
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<ECGetPaymentResponse>;
  updatePayment(
    technicalTransactionId: string,
    payload: ECTransactionUpdate,
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<ECTransactionSummary>;
  refundPayment(transactionId: string, payload: ECRefundPayload, customHeaders?: HeadersInit): Promise<void>;
  getMerchantTransaction(transactionId: string): Promise<ECGetMerchantTransactionResponse>;
  getWebshopInfo(): Promise<unknown>;
}

class EasyCreditApiClient implements EasyCreditClient {
  private readonly baseApiUrl: string;
  private readonly partnerBaseApiUrl: string;
  private readonly config: EasyCreditConfig;

  constructor(
    config: EasyCreditConfig,
    baseApiUrl = EASYCREDIT_BASE_API_URL,
    partnerBaseApiUrl = EASYCREDIT_PARTNER_BASE_API_URL,
  ) {
    this.config = config;
    this.baseApiUrl = baseApiUrl;
    this.partnerBaseApiUrl = partnerBaseApiUrl;
  }

  private getDefaultHeaders(): HeadersInit {
    const authString = btoa(`${this.config.webShopId}:${this.config.apiPassword}`);
    return {
      'Content-Type': 'application/json',
      Authorization: `Basic ${authString}`,
    };
  }

  private async handleResponse<T>(
    response: Response,
    code: ErrorCode,
    fallbackMessage = 'An error occurred',
  ): Promise<T> {
    if (!response.ok) {
      // Gateways can answer with null or a non-JSON body, which must not hide the status code.
      const errorData: Partial<ECTransactionError> = (await response.json().catch(() => ({}))) ?? {};
      // An empty title must still produce a usable message.
      const title = typeof errorData.title === 'string' && errorData.title.trim() ? errorData.title.trim() : undefined;
      const { violations } = errorData;
      throw new ConnectorError({
        code,
        message: title ?? fallbackMessage,
        httpErrorStatus: response.status,
        // Without a title and violations the key is left out, as in 1.1.0.
        ...((title || violations) && { fields: { ...(title && { title }), ...(violations && { violations }) } }),
      });
    }
    return response.json();
  }

  // easyCredit answers 202 when it accepted an asynchronous request; anything else must reach the caller as an error.
  private async postAccepted(
    url: string,
    body: object,
    failure: { code: ErrorCode; message: string; logMessage: string },
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<void> {
    const headers = { ...this.getDefaultHeaders(), ...customHeaders };
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        ...(signal && { signal }),
      });
    } catch (error: unknown) {
      log.error(failure.logMessage, error);
      throw new ECOutcomeUnknownError({
        code: failure.code,
        message: failure.message,
        httpErrorStatus: isAbortError(error) ? 504 : 502,
      });
    }

    if (response.status !== 202) {
      if (!response.ok) {
        await this.handleResponse(response, failure.code, failure.message).catch((error: Errorx) => {
          // easyCredit rejects a request with a 4xx; after a 5xx it may still book it.
          throw response.status >= 500
            ? new ECOutcomeUnknownError({
                code: failure.code,
                message: error.message,
                httpErrorStatus: error.httpErrorStatus,
                fields: error.fields,
              })
            : error;
        });
      }
      // A 2xx other than 202 is no accepted request either. Answer 502, a 2xx error reply could be read as success.
      throw new ECOutcomeUnknownError({ code: failure.code, message: failure.message, httpErrorStatus: 502 });
    }
  }

  public async integrationCheck(payload: object, customHeaders?: HeadersInit): Promise<boolean> {
    const headers = { ...this.getDefaultHeaders(), ...customHeaders };
    const response = await fetch(`${this.baseApiUrl}/payment/v3/webshop/integrationcheck`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    await this.handleResponse(response, ErrorCode.IntegrationCheckFailed);

    return true;
  }

  public async createPayment(payload: ECTransaction, customHeaders?: HeadersInit): Promise<ECCreatePaymentResponse> {
    const headers = { ...this.getDefaultHeaders(), ...customHeaders };
    const response = await fetch(`${this.baseApiUrl}/payment/v3/transaction`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return this.handleResponse(response, ErrorCode.TransactionCreationFailed);
  }

  public async authorizePayment(
    technicalTransactionId: string,
    orderId: string,
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<boolean> {
    await this.postAccepted(
      `${this.baseApiUrl}/payment/v3/transaction/${technicalTransactionId}/authorization`,
      orderId ? { orderId } : {},
      {
        code: ErrorCode.AuthorizationFailed,
        message: 'Authorization failed',
        logMessage: 'Failed to authorize the payment',
      },
      signal,
      customHeaders,
    );

    return true;
  }

  public async capturePayment(
    transactionId: string,
    orderId: string,
    trackingNumber?: string,
    customHeaders?: HeadersInit,
  ): Promise<void> {
    await this.postAccepted(
      `${this.partnerBaseApiUrl}/merchant/v3/transaction/${transactionId}/capture`,
      { orderId, trackingNumber },
      { code: ErrorCode.CaptureFailed, message: 'Capture failed', logMessage: 'Failed to capture the payment' },
      AbortSignal.timeout(EASYCREDIT_REQUEST_TIMEOUT_MS),
      customHeaders,
    );
  }

  public async getPayment(
    technicalTransactionId: string,
    signal?: AbortSignal,
    customHeaders?: HeadersInit,
  ): Promise<ECGetPaymentResponse> {
    const headers = { ...this.getDefaultHeaders(), ...customHeaders };
    const response = await fetch(`${this.baseApiUrl}/payment/v3/transaction/${technicalTransactionId}`, {
      method: 'GET',
      headers,
      ...(signal && { signal }),
    });
    return this.handleResponse(response, ErrorCode.TransactionLookupFailed);
  }

  // Without a response the outcome is unknown: easyCredit may have changed the amount or not.
  public async updatePayment(
    technicalTransactionId: string,
    payload: ECTransactionUpdate,
    signal: AbortSignal = AbortSignal.timeout(EASYCREDIT_REQUEST_TIMEOUT_MS),
    customHeaders?: HeadersInit,
  ): Promise<ECTransactionSummary> {
    const headers = { ...this.getDefaultHeaders(), ...customHeaders };
    let response: Response;
    try {
      response = await fetch(`${this.baseApiUrl}/payment/v3/transaction/${technicalTransactionId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
        signal,
      });
    } catch (error: unknown) {
      throw this.updateOutcomeUnknown(error);
    }
    // A 5xx may come from a gateway after easyCredit applied the change; only a 4xx is a definitive rejection.
    if (response.status >= 500) {
      throw this.updateOutcomeUnknown(`easyCredit answered ${response.status}`);
    }
    if (!response.ok) {
      return this.handleResponse(response, ErrorCode.TransactionUpdateFailed, 'Transaction update failed');
    }
    try {
      return (await response.json()) as ECTransactionSummary;
    } catch (error: unknown) {
      throw this.updateOutcomeUnknown(error);
    }
  }

  private updateOutcomeUnknown(cause: unknown): ECOutcomeUnknownError {
    log.error('Failed to update the transaction', cause);
    return new ECOutcomeUnknownError({
      code: ErrorCode.TransactionUpdateFailed,
      message: 'Transaction update failed',
      httpErrorStatus: isAbortError(cause) ? 504 : 502,
    });
  }

  public async refundPayment(
    transactionId: string,
    payload: ECRefundPayload,
    customHeaders?: HeadersInit,
  ): Promise<void> {
    await this.postAccepted(
      `${this.partnerBaseApiUrl}/merchant/v3/transaction/${transactionId}/refund`,
      payload,
      { code: ErrorCode.RefundFailed, message: 'Refund failed', logMessage: 'Failed to create refund' },
      AbortSignal.timeout(EASYCREDIT_REQUEST_TIMEOUT_MS),
      customHeaders,
    );
  }

  public async getMerchantTransaction(transactionId: string): Promise<ECGetMerchantTransactionResponse> {
    const headers: HeadersInit = { ...this.getDefaultHeaders() };

    const response = await fetch(`${this.partnerBaseApiUrl}/merchant/v3/transaction/${transactionId}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(EASYCREDIT_REQUEST_TIMEOUT_MS),
    });

    return await this.handleResponse(response, ErrorCode.MerchantTransactionLookupFailed);
  }

  public async getWebshopInfo(): Promise<unknown> {
    const response = await fetch(`${this.baseApiUrl}/payment/v3/webshop/${this.config.webShopId}`, {
      method: 'GET',
      headers: this.getDefaultHeaders(),
      // Checkout requests wait on this call, so don't let a hanging easyCredit API block them.
      signal: AbortSignal.timeout(EASYCREDIT_WEBSHOP_INFO_TIMEOUT_MS),
    });

    return await this.handleResponse(response, ErrorCode.WebshopInfoFailed);
  }
}

/**
 * Initializes the EasyCredit client with configuration from utils.
 * @returns {EasyCreditClient} Initialized client instance.
 */
export const initEasyCreditClient = (): EasyCreditClient => {
  const config = readConfiguration().easyCredit;
  return new EasyCreditApiClient(config);
};
