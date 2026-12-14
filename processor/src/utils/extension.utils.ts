import { createHmac, timingSafeEqual } from 'crypto';
import { readConfiguration } from './config.utils';
import { ORDER_SHIPPED_EXTENSION_PATH } from './constant.utils';

// Derived from API_PASSWORD, so no extra secret has to be configured; a password change redeploys and re-registers it.
export const getExtensionSecret = (): string =>
  createHmac('sha256', readConfiguration().easyCredit.apiPassword).update('order-shipped-extension').digest('hex');

export const isValidExtensionAuthorization = (header: string | undefined): boolean => {
  const expected = Buffer.from(`Bearer ${getExtensionSecret()}`);
  const actual = Buffer.from(header ?? '');

  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

export const buildExtensionUrl = (serviceUrl: string): string =>
  new URL(ORDER_SHIPPED_EXTENSION_PATH, serviceUrl.endsWith('/') ? serviceUrl : `${serviceUrl}/`).toString();
