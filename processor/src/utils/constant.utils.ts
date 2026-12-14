import { version as PACKAGE_VERSION } from '../../package.json';
import { ECTransactionPaymentType } from '../types/payment.types';

export const EASYCREDIT_BASE_API_URL = 'https://ratenkauf.easycredit.de/api';

export const EASYCREDIT_PARTNER_BASE_API_URL = 'https://partner.easycredit-ratenkauf.de/api';

export const LIBRARY_NAME = 'ShopmacherCommercetoolsEasyCreditConnector';

export const LIBRARY_VERSION = PACKAGE_VERSION;

export const VERSION_STRING = `${LIBRARY_NAME}/${LIBRARY_VERSION}`;

export const EASYCREDIT_WEBSHOP_INFO_TIMEOUT_MS = 10000;

export const EASYCREDIT_REQUEST_TIMEOUT_MS = 10000;

export const EASYCREDIT_WEBSHOP_INFO_RETRY_MS = 30000;

export const MAX_WEBSHOP_CACHE_TTL_SECONDS = 3600;

export const EASYCREDIT_PAYMENT_METHOD = 'easycredit';

export const EASYCREDIT_CONNECTOR_KEY = 'easycredit-connector';

export const EASYCREDIT_CONNECTOR_URL = 'easycredit-connector-url';

export const EASYCREDIT_REFUND_BOOKING_TYPE = 'RefundBooking';

export const EASYCREDIT_BOOKING_STATUS_DONE = 'DONE';

export const EASYCREDIT_BOOKING_STATUS_FAILED = 'FAILED';

export const EASYCREDIT_TRANSACTION_CUSTOM_TYPE_DEFAULT_KEY = 'easy-credit-technical-transaction-id';

export const EASYCREDIT_TECHNICAL_TRANSACTION_ID_FIELD = 'easyCreditTechnicalTransactionId';

export const EASYCREDIT_PAYMENT_TYPE_LABELS: Record<ECTransactionPaymentType, string> = {
  [ECTransactionPaymentType.ECTransactionInstallmentPayment]: 'easyCredit Ratenkauf',
  [ECTransactionPaymentType.ECTransactionBillPayment]: 'easyCredit Rechnung',
};

export const EASYCREDIT_INTEREST_FIELD = 'easyCreditInterest';

export const EASYCREDIT_TOTAL_VALUE_FIELD = 'easyCreditTotalValue';

// Set when the connector froze the cart for this attempt, so only that freeze is released again.
export const EASYCREDIT_CART_FROZEN_FIELD = 'easyCreditCartFrozen';

// Regular payments: hash of the billing and shipping address sent to easyCredit at create, checked at authorize.
export const EASYCREDIT_ADDRESS_HASH_FIELD = 'easyCreditAddressHash';

// Set right before the authorization request, so no concurrent call unfreezes the cart while it may be out.
export const EASYCREDIT_AUTHORIZATION_SENT_FIELD = 'easyCreditAuthorizationSent';

export function getTransactionCustomTypeKey(): string {
  return process.env.TRANSACTION_CUSTOM_TYPE_KEY ?? EASYCREDIT_TRANSACTION_CUSTOM_TYPE_DEFAULT_KEY;
}

export const EASYCREDIT_PAYMENT_CUSTOM_TYPE_DEFAULT_KEY = 'easy-credit-payment';

export const EASYCREDIT_EXPRESS_FIELD = 'easyCreditExpress';

// Set when the connector added the express placeholder address, so only that one is removed again.
export const EASYCREDIT_EXPRESS_PLACEHOLDER_FIELD = 'easyCreditExpressPlaceholderAddress';

// Id of the shipping method the connector put on the cart, so a release removes it only while the cart still has it.
export const EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD = 'easyCreditExpressShippingMethod';

export const EXPRESS_PLACEHOLDER_COUNTRY = 'DE';

export function getPaymentCustomTypeKey(): string {
  return process.env.PAYMENT_CUSTOM_TYPE_KEY ?? EASYCREDIT_PAYMENT_CUSTOM_TYPE_DEFAULT_KEY;
}

export const EASYCREDIT_CAPTURE_BOOKING_TYPE = 'ApiBooking';

// The scopes that may capture and refund; a token needs one of them.
export const PAYMENT_MODIFICATION_SCOPES = ['manage_payments', 'manage_checkout_payment_intents', 'manage_project'];

export const EASYCREDIT_AUTHORIZATION_POLL_INTERVAL_MS = 2000;

export const EASYCREDIT_AUTHORIZATION_TIMEOUT_MS = 30000;

export const EASYCREDIT_CALLBACK_LOOKUP_TIMEOUT_MS = 5000;

export const ORDER_SHIPPED_EXTENSION_KEY = 'easycredit-order-shipped-capture';

export const ORDER_SHIPPED_EXTENSION_PATH = 'extensions/order-shipped';

export const ORDER_SHIPPED_EXTENSION_TIMEOUT_MS = 10000;

// Below the extension timeout, so commercetools gets an answer before it gives up on the order update.
export const ORDER_SHIPPED_CAPTURE_BUDGET_MS = 7000;

export const EASYCREDIT_CAPTURE_ERROR_FIELD = 'easyCreditCaptureError';

// Every error response carries one of these codes. Each key equals its value.
export const ErrorCode = {
  // Cart and checkout
  AddressesUnmatched: 'AddressesUnmatched',
  InvalidBillingAddress: 'InvalidBillingAddress',
  InvalidShippingAddress: 'InvalidShippingAddress',
  InvalidAddress: 'InvalidAddress',
  InvalidCurrency: 'InvalidCurrency',
  PaymentTypeNotAvailable: 'PaymentTypeNotAvailable',
  InstallmentPaymentExcludedItems: 'InstallmentPaymentExcludedItems',
  BillPaymentExcludedItems: 'BillPaymentExcludedItems',
  InstallmentPaymentCheckFailed: 'InstallmentPaymentCheckFailed',
  BillPaymentCheckFailed: 'BillPaymentCheckFailed',
  InvalidAmount: 'InvalidAmount',
  CorporateCustomerNotAllowed: 'CorporateCustomerNotAllowed',
  InvalidPaymentMethod: 'InvalidPaymentMethod',
  InvalidResourceId: 'InvalidResourceId',
  InvalidSession: 'InvalidSession',
  InvalidRedirectUrl: 'InvalidRedirectUrl',
  // Payment state
  PaymentTransactionMissing: 'PaymentTransactionMissing',
  AuthorizationNotOpen: 'AuthorizationNotOpen',
  PaymentNotAuthorized: 'PaymentNotAuthorized',
  RefundTransactionMissing: 'RefundTransactionMissing',
  TransactionNotSuccess: 'TransactionNotSuccess',
  PaymentTypeUnknown: 'PaymentTypeUnknown',
  TransactionNotPreauthorized: 'TransactionNotPreauthorized',
  PaymentInProgress: 'PaymentInProgress',
  TransactionNotAuthorized: 'TransactionNotAuthorized',
  TransactionIsNotAuthorized: 'TransactionIsNotAuthorized',
  TransactionIsAuthorized: 'TransactionIsAuthorized',
  AmountMismatch: 'AmountMismatch',
  AuthorizationTimeout: 'AuthorizationTimeout',
  DecisionNotPositive: 'DecisionNotPositive',
  TransactionExpired: 'TransactionExpired',
  AddressChangedAfterApproval: 'AddressChangedAfterApproval',
  // Refund
  InvalidRefundAmount: 'InvalidRefundAmount',
  RefundAmountExceeded: 'RefundAmountExceeded',
  RefundsPending: 'RefundsPending',
  // Express
  ExpressShippingModeNotSupported: 'ExpressShippingModeNotSupported',
  ExpressNotConfigured: 'ExpressNotConfigured',
  ExpressAddressMissing: 'ExpressAddressMissing',
  ExpressAddressMismatch: 'ExpressAddressMismatch',
  ShippingMethodMissing: 'ShippingMethodMissing',
  ShippingMethodNotChangeable: 'ShippingMethodNotChangeable',
  NoShippingMethod: 'NoShippingMethod',
  NotExpressPayment: 'NotExpressPayment',
  AmountIncreaseNotPossible: 'AmountIncreaseNotPossible',
  // Capture
  CaptureFailed: 'CaptureFailed',
  CaptureBookingFailed: 'CaptureBookingFailed',
  // easyCredit
  EasyCreditUnavailable: 'EasyCreditUnavailable',
  IntegrationCheckFailed: 'IntegrationCheckFailed',
  TransactionCreationFailed: 'TransactionCreationFailed',
  AuthorizationFailed: 'AuthorizationFailed',
  TransactionLookupFailed: 'TransactionLookupFailed',
  TransactionUpdateFailed: 'TransactionUpdateFailed',
  RefundFailed: 'RefundFailed',
  MerchantTransactionLookupFailed: 'MerchantTransactionLookupFailed',
  WebshopInfoFailed: 'WebshopInfoFailed',
  // commercetools
  PaymentNotFound: 'PaymentNotFound',
  CartNotFound: 'CartNotFound',
  ConcurrentModification: 'ConcurrentModification',
  CommercetoolsError: 'CommercetoolsError',
  // Server
  RouteNotFound: 'RouteNotFound',
  Unauthorized: 'Unauthorized',
  // SDK (thrown by the SDK or the error handler, not by ConnectorError)
  General: 'General',
  RequiredField: 'RequiredField',
  InvalidField: 'InvalidField',
  InvalidJsonInput: 'InvalidJsonInput',
  invalid_token: 'invalid_token',
  insufficient_scope: 'insufficient_scope',
} as const;

// eslint-disable-next-line no-redeclare
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
