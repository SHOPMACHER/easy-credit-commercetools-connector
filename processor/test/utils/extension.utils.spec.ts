import { afterEach, describe, expect, it } from '@jest/globals';
import { buildExtensionUrl, getExtensionSecret, isValidExtensionAuthorization } from '../../src/utils/extension.utils';
import { signRedirectUrl } from '../../src/utils/redirect.utils';

describe('extension.utils', () => {
  const originalPassword = process.env.API_PASSWORD;

  afterEach(() => {
    process.env.API_PASSWORD = originalPassword;
  });

  describe('getExtensionSecret', () => {
    it('should be stable for the same API_PASSWORD', () => {
      expect(getExtensionSecret()).toBe(getExtensionSecret());
      expect(getExtensionSecret()).toMatch(/^[0-9a-f]{64}$/);
    });

    it('should change with API_PASSWORD', () => {
      const before = getExtensionSecret();
      process.env.API_PASSWORD = `${originalPassword}-changed`;

      expect(getExtensionSecret()).not.toBe(before);
    });

    it('should differ from a redirect signature', () => {
      expect(getExtensionSecret()).not.toBe(signRedirectUrl('order-shipped-extension', '', undefined));
    });
  });

  describe('isValidExtensionAuthorization', () => {
    it('should accept the Bearer secret', () => {
      expect(isValidExtensionAuthorization(`Bearer ${getExtensionSecret()}`)).toBe(true);
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['without Bearer', getExtensionSecret()],
      ['wrong secret', `Bearer ${'0'.repeat(64)}`],
      ['different length', `Bearer ${getExtensionSecret()}0`],
      ['Basic scheme', `Basic ${getExtensionSecret()}`],
    ])('should reject a %s header', (_, header) => {
      expect(isValidExtensionAuthorization(header)).toBe(false);
    });
  });

  describe('buildExtensionUrl', () => {
    it.each(['https://x.example.com', 'https://x.example.com/'])('should join %s with the route path', (url) => {
      expect(buildExtensionUrl(url)).toBe('https://x.example.com/extensions/order-shipped');
    });
  });
});
