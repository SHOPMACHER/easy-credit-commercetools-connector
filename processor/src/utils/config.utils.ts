import { CaptureTrigger, ConnectorEnvVars, ExpressButtonVisibility, WidgetVisibility } from '../types/index.types';
import { ECTransactionPaymentType } from '../types/payment.types';
import envValidators from '../validators/env.validators';
import { getValidateMessages } from '../validators/helpers.validators';

// An empty value counts as unset, so `KEY=` falls back to the default instead of failing validation.
const withDefault = (value: string | undefined, defaultValue: string): string =>
  value === undefined || value === '' ? defaultValue : value;

const parseList = (value: string | undefined): string[] => [
  ...new Set(
    (value ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  ),
];

/**
 * Read the configuration env vars
 * (Add yours accordingly)
 *
 * @returns The configuration with the correct env vars
 */
export const readConfiguration = () => {
  const envVars: ConnectorEnvVars = {
    commerceTools: {
      clientId: process.env.CTP_CLIENT_ID as string,
      clientSecret: process.env.CTP_CLIENT_SECRET as string,
      projectKey: process.env.CTP_PROJECT_KEY as string,
      scopes: process.env.CTP_SCOPES as string,
      region: process.env.CTP_REGION as string,
      sessionUrl: process.env.CTP_SESSION_URL as string,
    },
    easyCredit: {
      widgetEnabled: process.env.WIDGET_ENABLED as string,
      widgetVisibility: withDefault(process.env.WIDGET_VISIBILITY, 'PDP_AND_CART') as WidgetVisibility,
      expressButtonEnabled: withDefault(process.env.EXPRESS_BUTTON_ENABLED, '0'),
      expressButtonVisibility: withDefault(
        process.env.EXPRESS_BUTTON_VISIBILITY,
        'PDP_AND_CART',
      ) as ExpressButtonVisibility,
      webShopId: process.env.WEBSHOP_ID as string,
      apiPassword: process.env.API_PASSWORD as string,
      debug: process.env.DEBUG as string,
      billPaymentEnabled: withDefault(process.env.BILL_PAYMENT_ENABLED, '0'),
      webshopCacheTtl: withDefault(process.env.WEBSHOP_CACHE_TTL, '300'),
      billPaymentExcludedProductTypes: parseList(process.env.BILL_PAYMENT_EXCLUDED_PRODUCT_TYPES),
      billPaymentExcludedCustomLineItems: parseList(process.env.BILL_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS),
      // Defaults to on, so installations from before the toggle keep offering installment.
      installmentPaymentEnabled: withDefault(process.env.INSTALLMENT_PAYMENT_ENABLED, '1'),
      installmentPaymentExcludedProductTypes: parseList(process.env.INSTALLMENT_PAYMENT_EXCLUDED_PRODUCT_TYPES),
      installmentPaymentExcludedCustomLineItems: parseList(process.env.INSTALLMENT_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS),
      // Host names compare lowercase, as the URL parser lowercases them.
      redirectAllowedHosts: parseList(process.env.REDIRECT_ALLOWED_HOSTS?.toLowerCase()),
      installmentPaymentMinAmount: process.env.INSTALLMENT_PAYMENT_MIN_AMOUNT,
      installmentPaymentMaxAmount: process.env.INSTALLMENT_PAYMENT_MAX_AMOUNT,
      billPaymentMinAmount: process.env.BILL_PAYMENT_MIN_AMOUNT,
      billPaymentMaxAmount: process.env.BILL_PAYMENT_MAX_AMOUNT,
      captureTrigger: withDefault(process.env.CAPTURE_TRIGGER, 'API') as CaptureTrigger,
    },
  };

  const validationErrors = getValidateMessages(envValidators, envVars);

  if (validationErrors.length) {
    throw new Error(
      'Invalid Environment Variables please check your .env file. Details: ' + JSON.stringify(validationErrors),
    );
  }

  return envVars;
};

export type MerchantAmountLimits = {
  minAmount?: number;
  maxAmount?: number;
};

type PaymentTypeConfig = {
  enabled: boolean;
  excludedProductTypes: string[];
  excludedCustomLineItems: string[];
  amountLimits: MerchantAmountLimits;
  // Set when the merchant limits were dropped because they are not a valid range.
  invalidAmountLimits: boolean;
};

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

// EUR amount with up to 2 decimals; NaN marks a value that is set but invalid.
const parseAmount = (value: string | undefined): number | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  return AMOUNT_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN;
};

// Invalid limits are ignored instead of stopping the connector, so easyCredit's limits apply.
const parseAmountLimits = (
  min: string | undefined,
  max: string | undefined,
): Pick<PaymentTypeConfig, 'amountLimits' | 'invalidAmountLimits'> => {
  const minAmount = parseAmount(min);
  const maxAmount = parseAmount(max);
  const invalid =
    Number.isNaN(minAmount) ||
    Number.isNaN(maxAmount) ||
    (minAmount !== undefined && maxAmount !== undefined && minAmount > maxAmount);

  if (invalid) {
    return { amountLimits: {}, invalidAmountLimits: true };
  }

  return {
    amountLimits: {
      ...(minAmount !== undefined && { minAmount }),
      ...(maxAmount !== undefined && { maxAmount }),
    },
    invalidAmountLimits: false,
  };
};

// The merchant settings of one payment type, so callers don't branch on the type.
// Installment is only off for an explicit "0": readConfiguration defaults it to "1" for installations without the key.
export const getPaymentTypeConfig = (
  easyCredit: ConnectorEnvVars['easyCredit'],
  paymentType: ECTransactionPaymentType,
): PaymentTypeConfig =>
  paymentType === ECTransactionPaymentType.ECTransactionBillPayment
    ? {
        enabled: easyCredit.billPaymentEnabled === '1',
        excludedProductTypes: easyCredit.billPaymentExcludedProductTypes ?? [],
        excludedCustomLineItems: easyCredit.billPaymentExcludedCustomLineItems ?? [],
        ...parseAmountLimits(easyCredit.billPaymentMinAmount, easyCredit.billPaymentMaxAmount),
      }
    : {
        enabled: easyCredit.installmentPaymentEnabled !== '0',
        excludedProductTypes: easyCredit.installmentPaymentExcludedProductTypes ?? [],
        excludedCustomLineItems: easyCredit.installmentPaymentExcludedCustomLineItems ?? [],
        ...parseAmountLimits(easyCredit.installmentPaymentMinAmount, easyCredit.installmentPaymentMaxAmount),
      };

export const isShipmentStateCaptureEnabled = (): boolean =>
  readConfiguration().easyCredit.captureTrigger === 'CT_SHIPMENT_STATE';
