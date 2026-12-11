import {
  EASYCREDIT_ADDRESS_HASH_FIELD,
  EASYCREDIT_BOOKING_STATUS_DONE,
  EASYCREDIT_BOOKING_STATUS_FAILED,
  EASYCREDIT_CONNECTOR_KEY,
  EASYCREDIT_CONNECTOR_URL,
  EASYCREDIT_EXPRESS_FIELD,
  EASYCREDIT_EXPRESS_PLACEHOLDER_FIELD,
  EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD,
  EASYCREDIT_INTEREST_FIELD,
  EASYCREDIT_PAYMENT_METHOD,
  EASYCREDIT_PAYMENT_TYPE_LABELS,
  EASYCREDIT_TOTAL_VALUE_FIELD,
  getPaymentCustomTypeKey,
  LIBRARY_NAME,
  VERSION_STRING,
} from './constant.utils';
import {
  CTTransactionState,
  CTTransactionType,
  ECBooking,
  ECCreatePaymentResponse,
  ECGetPaymentResponse,
  ECTransaction,
  ECTransactionCustomerRelationship,
  ECTransactionOrderDetailsAddress,
  ECTransactionOrderDetailsShoppingCartInformation,
  ECTransactionPaymentType,
  ECTransactionRedirectLinksWithoutAuthorizationCallback,
  ECTransactionUpdate,
  PaymentResponse,
} from '../types/payment.types';
import { Cart, LineItem, Payment, PaymentDraft, Transaction } from '@commercetools/connect-payments-sdk';
import { convertCentsToEur, eurToCents } from './app.utils';
import { Address, BaseAddress, Money } from '@commercetools/platform-sdk/dist/declarations/src/generated/models/common';
import { getCustomObjectByKey } from '../commercetools/customObject.commercetools';
import { PaymentUpdateAction, TransactionDraft } from '@commercetools/platform-sdk';
import { getPaymentTypeConfig, readConfiguration } from './config.utils';
import { toPaymentMethod } from './payment.utils';
import { signRedirectUrl } from './redirect.utils';

// successUrl lets the cancel route send the shopper to the success page when the payment turns out to be authorized.
const buildCancelUrl = (connectorUrl: string, paymentId: string, redirectUrl: string, successUrl: string): string =>
  `${connectorUrl}/webhook/${paymentId}/cancel?redirectUrl=${encodeURIComponent(redirectUrl)}&successUrl=${encodeURIComponent(successUrl)}&sig=${signRedirectUrl(paymentId, redirectUrl, successUrl)}`;

export const mapAddress = (address: Address) => ({
  address: [address?.streetName?.trim(), address?.streetNumber?.trim()].filter(Boolean).join(' '),
  additionalAddressInformation: address?.additionalStreetInfo ?? '',
  zip: address?.postalCode ?? '',
  city: address?.city ?? '',
  country: address?.country ?? '',
  firstName: address?.firstName ?? '',
  lastName: address?.lastName ?? '',
});

export const mapLineItem = (lineItem: LineItem) => ({
  productName: lineItem.name.de ?? lineItem.name['de-DE'], // Assuming the name is in German
  quantity: lineItem.quantity,
  price: convertCentsToEur(lineItem.price.value.centAmount, lineItem.price.value.fractionDigits),
  articleNumber: [
    {
      numberType: 'GTIN',
      number: lineItem.variant.sku,
    },
  ],
});

const HOUSE_NUMBER = /^\d+[a-zA-Z]?(?:[-/]\d+[a-zA-Z]?)?$/;

// easyCredit sends street and house number in one line. A trailing house number (25, 25a, 3-5) is split off,
// anything else stays in streetName; mapAddress joins both back into the same line.
export const splitStreet = (address: string): Pick<BaseAddress, 'streetName' | 'streetNumber'> => {
  const parts = address.trim().split(/\s+/);
  const last = parts.at(-1) ?? '';

  return parts.length > 1 && HOUSE_NUMBER.test(last)
    ? { streetName: parts.slice(0, -1).join(' '), streetNumber: last }
    : { streetName: parts.join(' ') };
};

// easyCredit sends empty strings for fields the shopper left out; they are not written to commercetools.
const nonEmpty = (value: string | null | undefined): string | undefined =>
  value === '' || value === null ? undefined : value;

// Data minimization: name, phone and address only. The email goes to the cart, not to the address.
export const mapECAddressToCTAddress = (
  ecAddress: Partial<ECTransactionOrderDetailsAddress>,
  customer: ECGetPaymentResponse['transaction']['customer'],
): BaseAddress => {
  const phone = nonEmpty(customer?.contact?.mobilePhoneNumber);

  return {
    firstName: nonEmpty(ecAddress.firstName) ?? nonEmpty(customer?.firstName),
    lastName: nonEmpty(ecAddress.lastName) ?? nonEmpty(customer?.lastName),
    ...splitStreet(ecAddress.address ?? ''),
    additionalStreetInfo: nonEmpty(ecAddress.additionalAddressInformation),
    postalCode: nonEmpty(ecAddress.zip),
    city: nonEmpty(ecAddress.city),
    country: ecAddress.country ?? '',
    phone,
    mobile: phone,
  };
};

// The part of the order details that PATCH can change.
export const mapCTCartToECUpdate = (cart: Cart): ECTransactionUpdate => ({
  orderValue: convertCentsToEur(cart.totalPrice.centAmount, cart.totalPrice.fractionDigits),
  numberOfProductsInShoppingCart: cart.lineItems.length,
  shoppingCartInformation: cart.lineItems.map(mapLineItem) as ECTransactionOrderDetailsShoppingCartInformation[],
});

export type ExpressOptions = {
  express?: boolean;
};

export const mapCTCartToECPayment = async (
  cart: Cart,
  payment: Payment,
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
  customerRelationship: ECTransactionCustomerRelationship,
  paymentType: ECTransactionPaymentType = ECTransactionPaymentType.ECTransactionInstallmentPayment,
  { express = false }: ExpressOptions = {},
): Promise<ECTransaction> => {
  const connectorUrl = await getCustomObjectByKey(EASYCREDIT_CONNECTOR_KEY, EASYCREDIT_CONNECTOR_URL);

  const connectorUrlWithoutSplash = connectorUrl?.value.endsWith('/')
    ? connectorUrl?.value.slice(0, -1)
    : connectorUrl?.value;

  const shippingAddress = getShippingAddress(cart);
  const { easyCredit } = readConfiguration();

  return {
    orderDetails: {
      ...mapCTCartToECUpdate(cart),
      orderId: payment.id,
      withoutFlexprice: false,
      // Express leaves customer and addresses out, the shopper enters them on the easyCredit payment page.
      ...(!express && {
        invoiceAddress: mapAddress(cart.billingAddress as Address),
        shippingAddress: mapAddress(shippingAddress as Address),
      }),
    },
    ...(!express && {
      customer: {
        firstName: shippingAddress?.firstName ?? cart.billingAddress?.firstName ?? '',
        lastName: shippingAddress?.lastName ?? cart.billingAddress?.lastName ?? '',
        contact: {
          email: cart?.customerEmail ?? '',
          mobilePhoneNumber: shippingAddress?.phone ?? cart.billingAddress?.phone ?? '',
          phoneNumber: shippingAddress?.phone ?? cart.billingAddress?.phone ?? '',
          phoneNumbersConfirmed: true,
        },
      },
    }),
    shopsystem: {
      shopSystemManufacturer: LIBRARY_NAME,
      shopSystemModuleVersion: VERSION_STRING,
    },
    customerRelationship,
    redirectLinks: {
      urlDenial: buildCancelUrl(
        connectorUrlWithoutSplash,
        payment.id,
        redirectLinks.urlDenial,
        redirectLinks.urlSuccess,
      ),
      urlCancellation: buildCancelUrl(
        connectorUrlWithoutSplash,
        payment.id,
        redirectLinks.urlCancellation,
        redirectLinks.urlSuccess,
      ),
      urlSuccess: redirectLinks.urlSuccess,
      urlAuthorizationCallback: `${connectorUrlWithoutSplash}/webhook/${payment.id}/authorize`,
    },
    paymentType,
    // The easyCredit page offers the switch both ways, so both payment types must be enabled here.
    paymentSwitchPossible: Object.values(ECTransactionPaymentType).every(
      (type) => getPaymentTypeConfig(easyCredit, type).enabled,
    ),
  };
};

export const mapCTCartToCTPayment = (
  cart: Cart,
  paymentType: ECTransactionPaymentType = ECTransactionPaymentType.ECTransactionInstallmentPayment,
  {
    express = false,
    placeholderAddress = false,
    shippingMethodId,
  }: ExpressOptions & { placeholderAddress?: boolean; shippingMethodId?: string } = {},
): PaymentDraft => ({
  amountPlanned: {
    currencyCode: cart.totalPrice.currencyCode,
    centAmount: cart.totalPrice.centAmount,
  },
  paymentMethodInfo: {
    paymentInterface: EASYCREDIT_PAYMENT_METHOD,
    method: toPaymentMethod(paymentType),
    name: { de: EASYCREDIT_PAYMENT_TYPE_LABELS[paymentType] },
  },
  ...(express && {
    custom: {
      type: { typeId: 'type', key: getPaymentCustomTypeKey() },
      fields: {
        [EASYCREDIT_EXPRESS_FIELD]: true,
        [EASYCREDIT_EXPRESS_PLACEHOLDER_FIELD]: placeholderAddress,
        ...(shippingMethodId && { [EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD]: shippingMethodId }),
      },
    },
  }),
});

export const mapCreatePaymentResponse = (ecPayment: ECCreatePaymentResponse, payment: Payment): PaymentResponse => ({
  technicalTransactionId: ecPayment.technicalTransactionId,
  paymentId: payment.id,
  redirectUrl: ecPayment.redirectUrl,
  transactionInformation: {
    status: ecPayment.transactionInformation.status,
    decision: {
      decisionOutcome: ecPayment.transactionInformation.decision.decisionOutcome,
      decisionOutcomeText: ecPayment.transactionInformation.decision.decisionOutcomeText,
    },
  },
});

export const mapAmountToCTTransactionAmount = (amount: number): Money => ({
  centAmount: eurToCents(amount),
  currencyCode: 'EUR',
});

const AUTHORIZATION_ONLY_FIELDS = [
  EASYCREDIT_INTEREST_FIELD,
  EASYCREDIT_TOTAL_VALUE_FIELD,
  EASYCREDIT_ADDRESS_HASH_FIELD,
];

export const mapPendingChargeTransaction = (authorization: Transaction): TransactionDraft => ({
  type: CTTransactionType.Charge,
  state: CTTransactionState.Pending,
  amount: authorization.amount,
  interactionId: authorization.interactionId,
  timestamp: new Date().toISOString(),
  // The interest fields and the address hash belong to the Authorization transaction only.
  custom: authorization.custom && {
    ...authorization.custom,
    fields: Object.fromEntries(
      Object.entries(authorization.custom.fields).filter(([name]) => !AUTHORIZATION_ONLY_FIELDS.includes(name)),
    ),
  },
});

export const mapUpdateActionForRefunds = (
  ctPendingRefunds: Transaction[],
  ecCompletedRefunds: ECBooking[],
): PaymentUpdateAction[] => {
  const ecRefundMap = new Map(ecCompletedRefunds.map((item) => [item?.bookingId, item]));

  const updateActions = [];

  for (const ctRefundTransaction of ctPendingRefunds) {
    const ecRefund = ecRefundMap.get(ctRefundTransaction.id);

    if (
      ecRefund &&
      (ecRefund.status === EASYCREDIT_BOOKING_STATUS_DONE || ecRefund.status === EASYCREDIT_BOOKING_STATUS_FAILED)
    ) {
      updateActions.push({
        action: 'changeTransactionState',
        transactionId: ctRefundTransaction.id,
        state:
          ecRefund.status === EASYCREDIT_BOOKING_STATUS_DONE ? CTTransactionState.Success : CTTransactionState.Failure,
      });
    }
  }

  return updateActions as PaymentUpdateAction[];
};

export const getShippingAddress = (cart: Cart): Address | undefined => {
  if (cart.shippingMode === 'Multiple') {
    // Safely access first shipping address
    return cart.shipping?.[0]?.shippingAddress;
  }
  return cart.shippingAddress;
};

// Every address goods go to: all shipping addresses in Multiple mode, plus the item shipping addresses that items target.
export const getShippingDestinations = (cart: Cart): Address[] => {
  const shippingAddresses =
    cart.shippingMode === 'Multiple'
      ? cart.shipping.map(({ shippingAddress }) => shippingAddress)
      : [cart.shippingAddress];
  const targetedKeys = new Set(
    [...cart.lineItems, ...cart.customLineItems].flatMap(
      ({ shippingDetails }) => shippingDetails?.targets.map(({ addressKey }) => addressKey) ?? [],
    ),
  );
  const itemShippingAddresses = cart.itemShippingAddresses.filter(({ key }) => key && targetedKeys.has(key));

  return [...shippingAddresses, ...itemShippingAddresses].filter((address): address is Address => Boolean(address));
};
