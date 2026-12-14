import { Address, Cart, Errorx, Payment, Transaction } from '@commercetools/connect-payments-sdk';
import { compareAddress } from '../utils/commerceTools.utils';
import { eurToCents } from '../utils/app.utils';
import { ConnectorError } from '../libs/fastify/connector-error';
import { EASYCREDIT_PAYMENT_METHOD, ErrorCode } from '../utils/constant.utils';
import { getAddedTransaction, getSuccessTransaction, getTransaction } from '../utils/payment.utils';
import {
  CTTransactionState,
  CTTransactionType,
  ECTransactionPaymentType,
  PaymentTypeAvailability,
} from '../types/payment.types';

export const addressesUnmatchedError = (ecConfig: { webShopId: string }) =>
  new ConnectorError({
    code: ErrorCode.AddressesUnmatched,
    httpErrorStatus: 400,
    message: 'Liefer- und Rechnungsadresse sind nicht identisch oder nicht in Deutschland.',
    fields: ecConfig,
  });

export const validateAddresses = (
  billingAddress: Address | undefined,
  shippingAddress: Address | undefined,
  ecConfig: { webShopId: string },
  errors: Errorx[],
) => {
  if (!billingAddress) {
    errors.push(
      new ConnectorError({
        code: ErrorCode.InvalidBillingAddress,
        httpErrorStatus: 400,
        message: 'Rechnungsadresse kann nicht gefunden werden.',
        fields: ecConfig,
      }),
    );
  }

  if (!shippingAddress) {
    errors.push(
      new ConnectorError({
        code: ErrorCode.InvalidShippingAddress,
        httpErrorStatus: 400,
        message: 'Lieferadresse kann nicht gefunden werden.',
        fields: ecConfig,
      }),
    );
  }

  if (
    !billingAddress ||
    !shippingAddress ||
    !compareAddress(billingAddress, shippingAddress) ||
    billingAddress.country !== 'DE'
  ) {
    errors.push(addressesUnmatchedError(ecConfig));
  }

  if (billingAddress && shippingAddress && !isBillingAddressComplete(billingAddress)) {
    errors.push(
      new ConnectorError({
        code: ErrorCode.InvalidAddress,
        httpErrorStatus: 400,
        message: 'Die Adresse ist unvollständig oder ungültig.',
        fields: ecConfig,
      }),
    );
  }
};

const isBillingAddressComplete = (address: Address) =>
  [address.firstName, address.lastName, address.streetName, address.city].every((value) => !!value?.trim()) &&
  /^\d{5}$/.test(address.postalCode ?? '');

export const validateCurrency = (currencyCode: string, ecConfig: { webShopId: string }, errors: Errorx[]) => {
  if (currencyCode !== 'EUR') {
    errors.push(
      new ConnectorError({
        code: ErrorCode.InvalidCurrency,
        httpErrorStatus: 400,
        message: 'Die einzige verfügbare Währungsoption ist EUR.',
        fields: ecConfig,
      }),
    );
  }
};

// Availability errors are expected on every checkout page load where a payment type is hidden, so they log at debug.
export const paymentTypeNotAvailableError = (ecConfig: { webShopId: string }) =>
  new ConnectorError({
    code: ErrorCode.PaymentTypeNotAvailable,
    httpErrorStatus: 400,
    message: 'Die gewählte easyCredit-Zahlungsart ist für diesen Shop nicht verfügbar.',
    fields: ecConfig,
    skipLog: true,
  });

// The error codes keep the payment type in their name, so a storefront can tell which method was ruled out.
const EXCLUSION_ERRORS: Record<
  ECTransactionPaymentType,
  {
    excludedItemsCode: ErrorCode;
    checkFailedCode: ErrorCode;
    label: string;
  }
> = {
  [ECTransactionPaymentType.ECTransactionInstallmentPayment]: {
    excludedItemsCode: ErrorCode.InstallmentPaymentExcludedItems,
    checkFailedCode: ErrorCode.InstallmentPaymentCheckFailed,
    label: 'Der easyCredit-Ratenkauf',
  },
  [ECTransactionPaymentType.ECTransactionBillPayment]: {
    excludedItemsCode: ErrorCode.BillPaymentExcludedItems,
    checkFailedCode: ErrorCode.BillPaymentCheckFailed,
    label: 'Die Zahlung per easyCredit-Rechnung',
  },
};

// German format regardless of the runtime locale; cents always show two digits (99,90 rather than 99,9).
const formatEur = (amount: number): string =>
  amount.toLocaleString('de-DE', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 });

export const validatePaymentTypeAvailability = (
  amountInEur: number,
  availability: PaymentTypeAvailability,
  ecConfig: { webShopId: string },
  errors: Errorx[],
  paymentType: ECTransactionPaymentType,
) => {
  if (availability.available) {
    return;
  }

  const { enabled, exclusion, minAmount, maxAmount } = availability;
  const { excludedItemsCode, checkFailedCode, label } = EXCLUSION_ERRORS[paymentType];

  // Removing the item is the actionable fix, so it takes precedence over the amount limits.
  if (exclusion === 'cartItems') {
    errors.push(
      new ConnectorError({
        code: excludedItemsCode,
        httpErrorStatus: 400,
        message: `${label} ist für Gutscheine und andere nicht physische Artikel nicht möglich.`,
        fields: ecConfig,
      }),
    );

    return;
  }

  // The amount limits would hide that the cart items could not be checked at all.
  if (exclusion === 'checkFailed') {
    errors.push(
      new ConnectorError({
        code: checkFailedCode,
        httpErrorStatus: 503,
        message: `${label} ist derzeit nicht verfügbar.`,
        fields: ecConfig,
      }),
    );

    return;
  }

  // A disabled type stays unavailable at any amount, so its limits would only mislead the customer.
  if (
    enabled &&
    minAmount !== undefined &&
    maxAmount !== undefined &&
    (amountInEur < minAmount || amountInEur > maxAmount)
  ) {
    errors.push(
      new ConnectorError({
        code: ErrorCode.InvalidAmount,
        httpErrorStatus: 400,
        message: `Die Summe des Warenkorbs muss zwischen ${formatEur(minAmount)}€ und ${formatEur(maxAmount)}€ liegen.`,
        fields: ecConfig,
        skipLog: true,
      }),
    );

    return;
  }

  errors.push(paymentTypeNotAvailableError(ecConfig));
};

// easyCredit installment payment and pay by invoice are only offered to private persons.
export const validatePrivateCustomer = (
  cart: Cart,
  shippingDestinations: Address[],
  ecConfig: { webShopId: string },
  errors: Errorx[],
) => {
  const isCorporateCustomer =
    Boolean(cart.businessUnit) ||
    [cart.billingAddress, ...shippingDestinations].some((address) => Boolean(address?.company?.trim()));

  if (isCorporateCustomer) {
    errors.push(
      new ConnectorError({
        code: ErrorCode.CorporateCustomerNotAllowed,
        httpErrorStatus: 400,
        message: 'Die Zahlung mit easyCredit ist nur für Privatpersonen möglich.',
        fields: ecConfig,
      }),
    );
  }
};

export const isEasyCreditPayment = (payment: Payment): boolean =>
  payment.paymentMethodInfo?.paymentInterface?.toLowerCase() === EASYCREDIT_PAYMENT_METHOD;

// validateAddresses only compares the first destination, bill payment requires all of them to match the billing address.
export const validateShippingDestinations = (
  billingAddress: Address | undefined,
  shippingDestinations: Address[],
  ecConfig: { webShopId: string },
  errors: Errorx[],
) => {
  if (!billingAddress || errors.some(({ code }) => code === ErrorCode.AddressesUnmatched)) {
    return;
  }

  if (shippingDestinations.some((address) => !compareAddress(billingAddress, address))) {
    errors.push(addressesUnmatchedError(ecConfig));
  }
};

export const validatePayment = (payment: Payment) => {
  if (!isEasyCreditPayment(payment)) {
    throw new ConnectorError({
      code: ErrorCode.InvalidPaymentMethod,
      httpErrorStatus: 400,
      message: 'Invalid payment method',
    });
  }
};

export const validateSuccessTransaction = (payment: Payment) => {
  const successTransaction = getSuccessTransaction(payment);

  if (!successTransaction?.interactionId) {
    throw new ConnectorError({
      code: ErrorCode.PaymentNotAuthorized,
      httpErrorStatus: 400,
      message: 'Missing success transaction',
    });
  }
};

export const validateInitialOrPendingTransaction = (payment: Payment): Transaction => {
  let validTransaction;

  for (const transaction of payment.transactions) {
    if (
      transaction.type === CTTransactionType.Authorization &&
      (transaction.state === CTTransactionState.Initial || transaction.state === CTTransactionState.Pending) &&
      transaction.interactionId
    ) {
      validTransaction = transaction;

      break;
    }
  }

  if (!validTransaction) {
    throw new ConnectorError({
      code: ErrorCode.AuthorizationNotOpen,
      httpErrorStatus: 400,
      message: 'No interactionId found in any initial or pending transaction',
    });
  }

  return validTransaction;
};

export const validateTransaction = (payment: Payment) => {
  const transaction = getTransaction(payment);

  if (!transaction?.interactionId) {
    throw new ConnectorError({
      code: ErrorCode.PaymentTransactionMissing,
      httpErrorStatus: 400,
      message: 'Missing transaction',
    });
  }
};

export const validateInitialRefundTransaction = (before: Payment, after: Payment): Transaction => {
  const transaction = getAddedTransaction(before, after, CTTransactionType.Refund, CTTransactionState.Initial);

  if (!transaction) {
    throw new ConnectorError({
      code: ErrorCode.RefundTransactionMissing,
      httpErrorStatus: 400,
      message: 'Missing initial refund transaction',
    });
  }

  return transaction;
};

const invalidRefundAmountError = (message: string) =>
  new ConnectorError({ code: ErrorCode.InvalidRefundAmount, httpErrorStatus: 400, message });

// Checked before anything is read or written, so a malformed amount costs no easyCredit call. Returns the amount in cents.
export const validateRefundAmountFormat = (refundAmount: number): number => {
  const refundCents = eurToCents(refundAmount);

  // Float tolerance only: 19.99 * 100 is 1998.9999..., while 10.005 * 100 is 1000.4999...
  if (Math.abs(refundAmount * 100 - refundCents) > 1e-6) {
    throw invalidRefundAmountError('The refund amount must not have more than two decimal places');
  }

  if (refundCents <= 0) {
    throw invalidRefundAmountError('The refund amount must be greater than 0');
  }

  return refundCents;
};

// The Refund is added on the payment version read here, so a parallel refund cannot use the same remaining amount.
export const validateRefundAmountLeft = (payment: Payment, refundCents: number): void => {
  const refunds = payment.transactions.filter(
    ({ type, state }) => type === CTTransactionType.Refund && state !== CTTransactionState.Failure,
  );
  const refundedCents = refunds.reduce((sum, { amount }) => sum + amount.centAmount, 0);

  if (refundCents <= payment.amountPlanned.centAmount - refundedCents) {
    return;
  }
  // Open refunds reserve their amount until easyCredit completes their booking, so the caller needs to see them
  // when the refund would fit without them.
  const open = refunds.filter(({ state }) => state !== CTTransactionState.Success);
  const openCents = open.reduce((sum, { amount }) => sum + amount.centAmount, 0);
  if (open.length === 0 || refundCents > payment.amountPlanned.centAmount - refundedCents + openCents) {
    throw new ConnectorError({
      code: ErrorCode.RefundAmountExceeded,
      httpErrorStatus: 400,
      message: 'The refund amount cannot be greater than the payment amount minus the refunds that did not fail',
    });
  }
  throw new ConnectorError({
    code: ErrorCode.RefundsPending,
    httpErrorStatus: 400,
    message:
      'The refund amount cannot be greater than the payment amount minus the refunds that did not fail. ' +
      'Open refunds keep their amount until easyCredit completes their booking',
    fields: {
      openRefundCentAmount: openCents,
      currencyCode: payment.amountPlanned.currencyCode,
      openRefunds: open.map(({ id, state, amount }) => ({ transactionId: id, state, centAmount: amount.centAmount })),
    },
  });
};

export const validateECTransactionId = (transactionId: string) => {
  if (!/^[A-Z0-9]{6}$/.test(transactionId)) {
    throw new ConnectorError({
      code: ErrorCode.InvalidResourceId,
      message: 'Invalid transaction ID format.',
      httpErrorStatus: 400,
    });
  }
};
