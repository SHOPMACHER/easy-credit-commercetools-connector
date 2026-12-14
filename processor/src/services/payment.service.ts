import {
  Cart,
  ErrorInvalidField,
  Errorx,
  MultiErrorx,
  Payment,
  Transaction,
} from '@commercetools/connect-payments-sdk';
import { findCartByPaymentId, getCartById, getCartByPaymentId, updateCart } from '../commercetools/cart.commercetools';
import { isPaymentCustomTypeReady } from '../commercetools/customFields.commercetools';
import { getPaymentTypeConfig, readConfiguration } from '../utils/config.utils';

import {
  CTCartState,
  CTTransactionState,
  CTTransactionType,
  ECGetMerchantTransactionResponse,
  ECGetPaymentResponse,
  ECRefundPayload,
  ECTransactionCustomerRelationship,
  ECTransactionDecision,
  ECTransactionPaymentType,
  ECTransactionRedirectLinksWithoutAuthorizationCallback,
  ECTransactionStatus,
  ECTransactionSummary,
  GetPaymentMethodResponse,
  GetPaymentResponse,
  PaymentResponse,
  PaymentTypeExclusion,
  PaymentTypesAvailability,
} from '../types/payment.types';
import { Address, BaseAddress, PaymentUpdateAction, ShippingMethod } from '@commercetools/platform-sdk';
import { CartUpdateAction } from '@commercetools/platform-sdk/dist/declarations/src/generated/models/cart';
import { createHash } from 'node:crypto';
import { log } from '../libs/logger';
import {
  addressesUnmatchedError,
  isEasyCreditPayment,
  paymentTypeNotAvailableError,
  validateAddresses,
  validateCurrency,
  validateInitialOrPendingTransaction,
  validateInitialRefundTransaction,
  validatePayment,
  validatePaymentTypeAvailability,
  validatePrivateCustomer,
  validateRefundAmountFormat,
  validateRefundAmountLeft,
  validateShippingDestinations,
  validateSuccessTransaction,
  validateTransaction,
} from '../validators/payment.validators';
import { createPayment, getPaymentById, updatePayment } from '../commercetools/payment.commercetools';
import {
  getActiveCaptureTransaction,
  getAddedTransaction,
  getCaptureBooking,
  getCaptureResult,
  getOpenRefundTransactions,
  getPaymentType,
  getPendingCaptureTransactions,
  getSuccessCaptureTransactions,
  getSuccessTransaction,
  getTransaction,
  isExpressPayment,
  toPaymentMethod,
} from '../utils/payment.utils';
import { initEasyCreditClient } from '../client/easycredit.client';
import { ECOutcomeUnknownError } from '../client/easycredit.errors';
import { matchesECCartItems } from '../utils/cartItems.utils';
import {
  ExpressOptions,
  getShippingAddress,
  getShippingDestinations,
  mapAddress,
  mapAmountToCTTransactionAmount,
  mapCreatePaymentResponse,
  mapCTCartToCTPayment,
  mapCTCartToECPayment,
  mapCTCartToECUpdate,
  mapECAddressToCTAddress,
  mapPendingChargeTransaction,
} from '../utils/map.utils';
import { getMatchingShippingMethods } from '../commercetools/shippingMethod.commercetools';
import { convertCentsToEur, eurToCents } from '../utils/app.utils';
import {
  EASYCREDIT_ADDRESS_HASH_FIELD,
  EASYCREDIT_AUTHORIZATION_POLL_INTERVAL_MS,
  EASYCREDIT_AUTHORIZATION_SENT_FIELD,
  EASYCREDIT_AUTHORIZATION_TIMEOUT_MS,
  EASYCREDIT_BOOKING_STATUS_DONE,
  EASYCREDIT_BOOKING_STATUS_FAILED,
  EASYCREDIT_CALLBACK_LOOKUP_TIMEOUT_MS,
  EASYCREDIT_CART_FROZEN_FIELD,
  EASYCREDIT_EXPRESS_PLACEHOLDER_FIELD,
  EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD,
  EASYCREDIT_INTEREST_FIELD,
  EASYCREDIT_PAYMENT_TYPE_LABELS,
  EASYCREDIT_REQUEST_TIMEOUT_MS,
  EASYCREDIT_TOTAL_VALUE_FIELD,
  ErrorCode,
  EXPRESS_PLACEHOLDER_COUNTRY,
  getPaymentCustomTypeKey,
  getTransactionCustomTypeKey,
} from '../utils/constant.utils';
import { ConnectorError } from '../libs/fastify/connector-error';
import { getPaymentTypesAvailability } from './webshop.service';
import { settleOpenRefunds } from './easycreditNotification.service';
import { captureBookingFailedError } from '../utils/captureError.utils';
import { getPaymentTypeExclusion } from './paymentTypeRestriction.service';
import { getCustomerRelationship } from './customerRelationship.service';

// Callers that omit a type stay on installment.
const DEFAULT_PAYMENT_TYPE = ECTransactionPaymentType.ECTransactionInstallmentPayment;

const ALL_PAYMENT_TYPES = Object.values(ECTransactionPaymentType);

// Each payment type can rule out non-physical items; a failed product type lookup keeps that type closed.
const applyExclusion = async (
  cart: Cart,
  paymentTypes: PaymentTypesAvailability,
  paymentType: ECTransactionPaymentType,
): Promise<PaymentTypesAvailability> => {
  const availability = paymentTypes[paymentType];

  if (!availability.enabled) {
    return paymentTypes;
  }

  const withUnavailableType = (exclusion: PaymentTypeExclusion): PaymentTypesAvailability => ({
    ...paymentTypes,
    [paymentType]: { ...availability, available: false, exclusion },
  });

  try {
    const { productTypeKeys, customLineItems } = await getPaymentTypeExclusion(cart, paymentType);

    if (productTypeKeys.length === 0 && customLineItems.length === 0) {
      return paymentTypes;
    }

    log.info('Payment type is excluded for the cart items', {
      cartId: cart.id,
      paymentType,
      productTypeKeys,
      customLineItems,
    });

    return withUnavailableType('cartItems');
  } catch (error: unknown) {
    log.error(`Failed to check the items of cart ${cart.id} for ${paymentType}, it is not offered`, error);

    return withUnavailableType('checkFailed');
  }
};

// Checked before the cart is read, so a deployment with a payment type switched off never loads the cart for it.
const assertPaymentTypeEnabled = (paymentType: ECTransactionPaymentType) => {
  const { easyCredit } = readConfiguration();

  if (!getPaymentTypeConfig(easyCredit, paymentType).enabled) {
    throw new MultiErrorx([paymentTypeNotAvailableError({ webShopId: easyCredit.webShopId })]);
  }
};

// Express skips the address checks: the address comes from easyCredit after the payment page.
const collectCartDataErrors = (
  cart: Cart,
  paymentType: ECTransactionPaymentType,
  ecConfig: { webShopId: string },
  errors: Errorx[],
  { express = false }: ExpressOptions = {},
) => {
  if (!express) {
    validateAddresses(cart.billingAddress, getShippingAddress(cart), ecConfig, errors);
  } else if (cart.shippingMode === 'Multiple') {
    // easyCredit returns one address, and commercetools cannot freeze a Multiple cart without item shipping details.
    errors.push(
      new ConnectorError({
        code: ErrorCode.ExpressShippingModeNotSupported,
        httpErrorStatus: 400,
        message: 'Der Express-Checkout unterstützt keine Lieferung an mehrere Adressen.',
        fields: ecConfig,
      }),
    );
  }
  validateCurrency(cart.totalPrice.currencyCode, ecConfig, errors);

  if (paymentType === ECTransactionPaymentType.ECTransactionBillPayment) {
    const shippingDestinations = express ? [] : getShippingDestinations(cart);

    if (!express) {
      validateShippingDestinations(cart.billingAddress, shippingDestinations, ecConfig, errors);
    }
    validatePrivateCustomer(cart, shippingDestinations, ecConfig, errors);
  }
};

const validateCartData = (
  cart: Cart,
  paymentType: ECTransactionPaymentType,
  ecConfig: { webShopId: string },
  options: ExpressOptions = {},
) => {
  const errors: Errorx[] = [];

  collectCartDataErrors(cart, paymentType, ecConfig, errors, options);

  if (errors.length > 0) {
    throw new MultiErrorx(errors);
  }
};

// Only the requested type is checked against the cart items; handlePaymentMethod adds the other one for the response.
const validateAvailability = async (
  cart: Cart,
  amount: number,
  paymentType: ECTransactionPaymentType,
  ecConfig: { webShopId: string },
): Promise<PaymentTypesAvailability> => {
  const errors: Errorx[] = [];
  const paymentTypes = await applyExclusion(cart, await getPaymentTypesAvailability(amount), paymentType);

  validatePaymentTypeAvailability(amount, paymentTypes[paymentType], ecConfig, errors, paymentType);

  if (errors.length > 0) {
    throw new MultiErrorx(errors);
  }

  return paymentTypes;
};

// Throws a MultiErrorx if easyCredit cannot be offered for the cart.
// The enabler hides a payment type only on availability errors, so they must win over cart errors that render an alert.
const validateCart = async (
  cart: Cart,
  paymentType: ECTransactionPaymentType,
  options: ExpressOptions = {},
): Promise<PaymentTypesAvailability> => {
  const ecConfig = { webShopId: readConfiguration().easyCredit.webShopId };
  const amount = convertCentsToEur(cart.totalPrice.centAmount, cart.totalPrice.fractionDigits);

  const paymentTypes = await validateAvailability(cart, amount, paymentType, ecConfig);
  validateCartData(cart, paymentType, ecConfig, options);

  return paymentTypes;
};

const REDIRECT_LINK_KEYS = ['urlSuccess', 'urlCancellation', 'urlDenial'] as const;

// Whitespace, control characters and backslashes are dropped or rewritten by the URL parser, so the checked link could
// differ from the one a browser follows.
const hasUnsafeLinkCharacter = (value: string): boolean =>
  [...value].some((char) => /[\s\\]/.test(char) || char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);

const getRedirectAllowedHosts = (): string[] => readConfiguration().easyCredit.redirectAllowedHosts ?? [];

const parseRedirectLink = (value: string, allowedHosts: string[]): URL | undefined => {
  const url = !hasUnsafeLinkCharacter(value) && URL.canParse(value) ? new URL(value) : undefined;

  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return undefined;
  }

  return allowedHosts.length === 0 || allowedHosts.includes(url.hostname) ? url : undefined;
};

// The shopper lands on these links, so only plain absolute web links: no other scheme, no credentials (which would make
// https://shop.example.com@evil.example open evil.example) and, if configured, only the shop's hosts.
// Returns the parsed form, so the link that is stored and signed is the one that was checked.
const assertRedirectLinks = (
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
): ECTransactionRedirectLinksWithoutAuthorizationCallback => {
  const allowedHosts = getRedirectAllowedHosts();
  const checked = { ...redirectLinks };

  for (const key of REDIRECT_LINK_KEYS) {
    const url = parseRedirectLink(redirectLinks[key], allowedHosts);

    if (!url) {
      throw new ErrorInvalidField(
        `redirectLinks.${key}`,
        redirectLinks[key],
        allowedHosts.length > 0
          ? `absolute http or https URL without user name or password on one of the hosts ${allowedHosts.join(', ')}`
          : 'absolute http or https URL without user name or password',
      );
    }

    checked[key] = url.href;
  }

  return checked;
};

// Regular links stay unchecked unless the merchant configured the allowed hosts, so existing integrations keep working.
const checkRedirectLinks = (
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
  { express = false }: ExpressOptions,
): ECTransactionRedirectLinksWithoutAuthorizationCallback =>
  express || getRedirectAllowedHosts().length > 0 ? assertRedirectLinks(redirectLinks) : redirectLinks;

const assertSessionCart = (cartId: string | undefined): string => {
  if (!cartId) {
    throw new ConnectorError({
      code: ErrorCode.InvalidSession,
      message: 'The session has no cart.',
      httpErrorStatus: 400,
    });
  }

  return cartId;
};

// Without the payment custom type the express payment cannot be flagged, so express is refused before the cart changes.
const assertExpressConfigured = async (): Promise<void> => {
  const typeKey = getPaymentCustomTypeKey();

  if (!(await isPaymentCustomTypeReady(typeKey))) {
    throw new ConnectorError({
      code: ErrorCode.ExpressNotConfigured,
      message: 'Der Express-Checkout ist nicht eingerichtet.',
      privateMessage: `The payment custom type "${typeKey}" is missing or incomplete, redeploy the connector to create it`,
      httpErrorStatus: 503,
    });
  }
};

const ownsPlaceholderAddress = (payment: Payment): boolean =>
  payment.custom?.fields?.[EASYCREDIT_EXPRESS_PLACEHOLDER_FIELD] === true;

// What an express attempt put on the cart itself, so a release removes only that.
type ConnectorCartChanges = { placeholder: boolean; shippingMethodId?: string };

const getConnectorCartChanges = (payment: Payment): ConnectorCartChanges => {
  const shippingMethodId = payment.custom?.fields?.[EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD];

  return {
    placeholder: ownsPlaceholderAddress(payment),
    shippingMethodId: typeof shippingMethodId === 'string' && shippingMethodId ? shippingMethodId : undefined,
  };
};

// Only the country is set: anything else means the shop or the express return replaced the placeholder.
const isPlaceholderAddress = (address: Cart['shippingAddress']): boolean =>
  !!address &&
  address.country === EXPRESS_PLACEHOLDER_COUNTRY &&
  Object.entries(address).every(([field, value]) => field === 'country' || value === undefined || value === '');

const ownsCartFreeze = (payment: Payment): boolean =>
  getTransaction(payment)?.custom?.fields?.[EASYCREDIT_CART_FROZEN_FIELD] === true;

// Written with the payment version, so a concurrent write to the same attempt fails with 409.
// false while a release is running; removed (undefined) once the cart is unfrozen.
const setCartFrozenFlag = (payment: Payment, value: boolean | undefined): Promise<Payment> =>
  updatePayment(payment, [
    {
      action: 'setTransactionCustomField',
      transactionId: (getTransaction(payment) as Transaction).id,
      name: EASYCREDIT_CART_FROZEN_FIELD,
      value,
    },
  ]);

const isAuthorizationSent = (payment: Payment): boolean =>
  getTransaction(payment)?.custom?.fields?.[EASYCREDIT_AUTHORIZATION_SENT_FIELD] === true;

// Puts the cart back to its state before the attempt: unfrozen, without the placeholder and without the shipping method
// the connector added, unless the shopper chose another one since.
// A shipping method blocks unsetting the address; without an address before the attempt the shopper can only have set it on the placeholder.
const releaseCartActions = (cart: Cart, changes: ConnectorCartChanges[]): CartUpdateAction[] => {
  const removePlaceholder =
    changes.some(({ placeholder }) => placeholder) && isPlaceholderAddress(cart.shippingAddress);
  const methodId = cart.shippingInfo?.shippingMethod?.id;
  const removeMethod =
    !!cart.shippingInfo &&
    (removePlaceholder || (!!methodId && changes.some(({ shippingMethodId }) => shippingMethodId === methodId)));

  return [
    ...(cart.cartState === CTCartState.Frozen ? [{ action: 'unfreezeCart' as const }] : []),
    ...(removeMethod ? [{ action: 'setShippingMethod' as const }] : []),
    ...(removePlaceholder ? [{ action: 'setShippingAddress' as const }] : []),
  ];
};

const releaseCart = async (cart: Cart, changes: ConnectorCartChanges[]): Promise<void> => {
  const actions = releaseCartActions(cart, changes);

  if (actions.length > 0) {
    await updateCart(cart, actions);
  }
};

// An open attempt may still need its placeholder, and a Pending or authorized one needs the frozen cart for its order.
const holdsCart = (payment: Payment): boolean => {
  const state = getTransaction(payment)?.state;
  return (
    state === CTTransactionState.Initial || state === CTTransactionState.Pending || state === CTTransactionState.Success
  );
};

// The attempt is over. Its cart stays frozen while another easyCredit attempt on it holds it.
// Safe to repeat, so a retry after a failed release frees the cart. A discarded attempt is on no cart any more.
const releaseCartOfEndedAttempt = async (payment: Payment): Promise<void> => {
  const cart = await findCartByPaymentId(payment.id);

  if (!cart) {
    return;
  }

  for (const { id } of cart.paymentInfo?.payments ?? []) {
    if (id !== payment.id) {
      const other = await getPaymentById(id);

      if (isEasyCreditPayment(other) && holdsCart(other)) {
        return;
      }
    }
  }

  await releaseCart(cart, [getConnectorCartChanges(payment)]);
};

// ended: easyCredit can no longer authorize it. open: the shopper may still be on the easyCredit page.
// live: easyCredit authorized or may authorize it (PREAUTHORIZED waits for the shop's authorize).
type AbandonedAttemptState = 'ended' | 'open' | 'live';

const getAbandonedAttemptState = async (payment: Payment): Promise<AbandonedAttemptState> => {
  const transaction = getTransaction(payment);

  if (!transaction || transaction.state === CTTransactionState.Failure) {
    return 'ended';
  }
  if (transaction.state !== CTTransactionState.Initial) {
    return 'live';
  }

  try {
    const { status } = await initEasyCreditClient().getPayment(
      transaction.custom?.fields.easyCreditTechnicalTransactionId as string,
      AbortSignal.timeout(EASYCREDIT_CALLBACK_LOOKUP_TIMEOUT_MS),
    );

    if (status === ECTransactionStatus.DECLINED || status === ECTransactionStatus.EXPIRED) {
      return 'ended';
    }
    return status === ECTransactionStatus.OPEN ? 'open' : 'live';
  } catch (error: unknown) {
    if (isEndedAtEasyCredit(error)) {
      return 'ended';
    }
    log.warn('Could not check the abandoned express attempt, keeping it', { paymentId: payment.id, error });
    return 'live';
  }
};

// An express attempt left without a callback keeps the placeholder on the cart, which the regular address checks reject.
// The payment type check only ends attempts that are over; a create also ends an open one, as a type switch does
// (discardStaleAttempts), and throws PaymentInProgress for a live one.
const getPlaceholderOwners = async (cart: Cart): Promise<Payment[]> => {
  const owners: Payment[] = [];

  for (const { id } of cart.paymentInfo?.payments ?? []) {
    const payment = await getPaymentById(id);

    if (isEasyCreditPayment(payment) && ownsPlaceholderAddress(payment)) {
      owners.push(payment);
    }
  }

  return owners;
};

// Only reads, so a kept attempt leaves every payment and the cart untouched. A create throws instead of keeping one.
const canEndAttempts = async (owners: Payment[], endOpen: boolean): Promise<boolean> => {
  for (const owner of owners) {
    const state = await getAbandonedAttemptState(owner);

    if (state === 'live' && endOpen) {
      throw paymentInProgressError();
    }
    if (state === 'live' || (state === 'open' && !endOpen)) {
      return false;
    }
  }

  return true;
};

const releaseAbandonedExpressAttempts = async (cart: Cart, { endOpen }: { endOpen: boolean }): Promise<Cart> => {
  if (!isPlaceholderAddress(cart.shippingAddress)) {
    return cart;
  }

  const owners = await getPlaceholderOwners(cart);

  if (owners.length === 0 || !(await canEndAttempts(owners, endOpen))) {
    return cart;
  }

  for (const owner of owners) {
    if (
      getTransaction(owner)?.state === CTTransactionState.Initial &&
      !(await setTransactionState(owner.id, CTTransactionState.Failure, CTTransactionState.Initial))
    ) {
      throw paymentInProgressError();
    }
  }

  log.info('Ended an abandoned express attempt before the regular checkout', {
    cartId: cart.id,
    paymentIds: owners.map(({ id }) => id),
  });

  return updateCart(cart, [
    ...releaseCartActions(cart, owners.map(getConnectorCartChanges)),
    ...owners.map(({ id }) => ({ action: 'removePayment' as const, payment: { typeId: 'payment' as const, id } })),
  ]);
};

// The availability check must not fail on a cleanup it could not do; the address check then reports the placeholder.
const releaseAbandonedExpressAttemptsQuietly = async (cart: Cart): Promise<Cart> => {
  try {
    return await releaseAbandonedExpressAttempts(cart, { endOpen: false });
  } catch (error: unknown) {
    log.warn('Could not end the abandoned express attempt of the cart', { cartId: cart.id, error });
    return cart;
  }
};

const expressAddressMissingError = () =>
  new ConnectorError({
    code: ErrorCode.ExpressAddressMissing,
    message: 'Die Adresse aus dem easyCredit Express-Checkout fehlt im Warenkorb.',
    httpErrorStatus: 400,
  });

// sessionCartId: the regular routes take the cartId from the request, so only the session's own cart is cleaned up.
type CheckoutOptions = ExpressOptions & { sessionCartId?: string };

const cleansAbandonedAttempts = (cartId: string, { express = false, sessionCartId }: CheckoutOptions): boolean =>
  !express && !!sessionCartId && sessionCartId === cartId;

// Not logged here: the error handler already logs every error it answers with.
export const handlePaymentMethod = async (
  cartId: string,
  paymentType: ECTransactionPaymentType = DEFAULT_PAYMENT_TYPE,
  options: CheckoutOptions = {},
): Promise<GetPaymentMethodResponse> => {
  assertPaymentTypeEnabled(paymentType);
  const fetched = await getCartById(cartId);
  const cart = cleansAbandonedAttempts(cartId, options)
    ? await releaseAbandonedExpressAttemptsQuietly(fetched)
    : fetched;
  let paymentTypes = await validateCart(cart, paymentType, options);

  for (const otherType of ALL_PAYMENT_TYPES.filter((type) => type !== paymentType)) {
    paymentTypes = await applyExclusion(cart, paymentTypes, otherType);
  }

  return {
    webShopId: readConfiguration().easyCredit.webShopId,
    amount: convertCentsToEur(cart.totalPrice.centAmount, cart.totalPrice.fractionDigits),
    paymentTypes,
  };
};

// The method the shopper chose while it still matches, otherwise the default one.
const pickShippingMethod = (matching: ShippingMethod[], currentId?: string): ShippingMethod | undefined =>
  matching.find(({ id }) => id === currentId) ?? matching.find(({ isDefault }) => isDefault) ?? matching[0];

// easyCredit rejects a PATCH that raises the amount, so like the Magento plugin the express init already includes the
// shipping costs of the default method. Without a matching method the cart gets none.
const pickExpressInitShippingMethod = async (cart: Cart): Promise<string | undefined> => {
  if (cart.shippingInfo || cart.shippingMode === 'Multiple') {
    return undefined;
  }

  const matching = await getMatchingShippingMethods(
    cart,
    cart.shippingAddress ? undefined : EXPRESS_PLACEHOLDER_COUNTRY,
  );

  return pickShippingMethod(matching)?.id;
};

const shippingMethodMissingError = () =>
  new ConnectorError({
    code: ErrorCode.ShippingMethodMissing,
    message: 'Der Warenkorb hat keine Versandart, und sie kann nicht mehr gesetzt werden.',
    httpErrorStatus: 400,
  });

// HardFreeze rejects setShippingMethod, so such a cart could never include the shipping costs easyCredit has to finance.
const assertExpressShippingMethodSettable = (cart: Cart, { express = false }: ExpressOptions): void => {
  if (express && cart.cartState === CTCartState.Frozen && cart.freezeStrategy === 'HardFreeze' && !cart.shippingInfo) {
    throw shippingMethodMissingError();
  }
};

// The cart stays editable until the authorization freezes it. commercetools sets a shipping method only on a cart with a
// shipping address, so an express cart without one gets the placeholder, which the express return replaces.
// A cart the shop froze keeps its freeze; a HardFreeze cart without shipping method was refused before.
// Returns what the connector added, so the cleanup removes only that.
const addExpressDefaults = async (
  cart: Cart,
  { express = false }: ExpressOptions = {},
): Promise<{ cart: Cart; added: ConnectorCartChanges }> => {
  if (!express) {
    return { cart, added: { placeholder: false } };
  }

  const shippingMethodId = await pickExpressInitShippingMethod(cart);
  const addedPlaceholder = !cart.shippingAddress;
  const actions: CartUpdateAction[] = [
    ...(addedPlaceholder
      ? [{ action: 'setShippingAddress' as const, address: { country: EXPRESS_PLACEHOLDER_COUNTRY } }]
      : []),
    ...(shippingMethodId
      ? [
          {
            action: 'setShippingMethod' as const,
            shippingMethod: { typeId: 'shipping-method' as const, id: shippingMethodId },
          },
        ]
      : []),
  ];

  return {
    cart: actions.length > 0 ? await updateCart(cart, actions) : cart,
    added: { placeholder: addedPlaceholder, shippingMethodId },
  };
};

// Without a transaction the payment is an orphan on the cart. Unfreeze first, as removePayment on a frozen cart is undocumented.
const restoreAfterFailedCreate = async (
  cart: Cart,
  owned: ConnectorCartChanges,
  orphanPaymentId?: string,
): Promise<void> => {
  const orphanCleanup: CartUpdateAction[] = orphanPaymentId
    ? [{ action: 'removePayment', payment: { typeId: 'payment', id: orphanPaymentId } }]
    : [];
  const actions = [...releaseCartActions(cart, [owned]), ...orphanCleanup];

  if (actions.length === 0) {
    return;
  }

  try {
    await updateCart(cart, actions);
  } catch (cleanupError: unknown) {
    log.error('Failed to restore the cart after a failed payment creation', cleanupError);
  }
};

// What the new attempt added itself, plus what it took over from a discarded one.
const mergeCartChanges = (added: ConnectorCartChanges, inherited: ConnectorCartChanges): ConnectorCartChanges => ({
  placeholder: added.placeholder || inherited.placeholder,
  shippingMethodId: added.shippingMethodId ?? inherited.shippingMethodId,
});

const getItemIds = ({ lineItems, customLineItems }: Cart): string =>
  [...lineItems, ...customLineItems].map(({ id }) => id).join(',');

// What the cart rules depend on, to re-validate only a cart that changed since the last check.
const getCheckedState = (cart: Cart): string =>
  [cart.totalPrice.centAmount, cart.totalPrice.currencyCode, getItemIds(cart)].join('|');

// Regular creates pass the shop's customerRelationship; express derives it from commercetools.
const createPaymentForCart = async (
  cartId: string,
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
  paymentType: ECTransactionPaymentType,
  options: CheckoutOptions,
  customerRelationship?: ECTransactionCustomerRelationship,
): Promise<PaymentResponse> => {
  let cart: Cart | null = null;
  let shouldRestoreCart = false;
  let owned: ConnectorCartChanges = { placeholder: false };
  // Id of a payment that is attached to the cart but has no transaction written yet
  const orphan: { paymentId?: string } = {};
  try {
    assertPaymentTypeEnabled(paymentType);
    const checkedLinks = checkRedirectLinks(redirectLinks, options);
    if (options.express) {
      await assertExpressConfigured();
    }
    cart = await getCartById(cartId);
    if (cleansAbandonedAttempts(cartId, options)) {
      cart = await releaseAbandonedExpressAttempts(cart, { endOpen: true });
    }
    await validateCart(cart, paymentType, options);
    assertExpressShippingMethodSettable(cart, options);
    let checkedState = getCheckedState(cart);

    // After validation, so a rejected request leaves the cart untouched. The re-validation below covers an unfreeze
    // that repriced the cart.
    const discard = await discardStaleAttempts(cart);
    const prepared = await addExpressDefaults(discard.cart, options);
    cart = prepared.cart;
    owned = mergeCartChanges(prepared.added, discard.inherited);
    shouldRestoreCart = true;

    // The shipping costs, an unfreeze or a 0 € gift line item can change the cart, so the checks above may no longer hold.
    if (getCheckedState(cart) !== checkedState) {
      await validateCart(cart, paymentType, options);
      checkedState = getCheckedState(cart);
    }

    const plannedAmount = cart.totalPrice;
    const ctPayment = await createPayment(
      mapCTCartToCTPayment(cart, paymentType, {
        ...options,
        placeholderAddress: owned.placeholder,
        shippingMethodId: owned.shippingMethodId,
      }),
    );
    cart = await updateCart(cart, [{ action: 'addPayment', payment: { typeId: 'payment', id: ctPayment.id } }]);
    orphan.paymentId = ctPayment.id;

    // An Active cart is recalculated on every update, so attaching the payment can apply a price or discount change.
    if (getCheckedState(cart) !== checkedState) {
      await validateCart(cart, paymentType, options);
    }
    const amountPlannedSync: PaymentUpdateAction[] =
      cart.totalPrice.centAmount !== plannedAmount.centAmount ||
      cart.totalPrice.currencyCode !== plannedAmount.currencyCode
        ? [
            {
              action: 'changeAmountPlanned',
              amount: { currencyCode: cart.totalPrice.currencyCode, centAmount: cart.totalPrice.centAmount },
            },
          ]
        : [];

    const ecPayment = await initEasyCreditClient().createPayment(
      await mapCTCartToECPayment(
        cart,
        ctPayment,
        checkedLinks,
        customerRelationship ?? (await getCustomerRelationship(cart)),
        paymentType,
        options,
      ),
    );

    const transactionState =
      ecPayment.transactionInformation.decision.decisionOutcome === ECTransactionDecision.NEGATIVE
        ? CTTransactionState.Failure
        : CTTransactionState.Initial;

    await updatePayment(ctPayment, [
      ...amountPlannedSync,
      {
        action: 'addTransaction',
        transaction: {
          state: transactionState,
          type: CTTransactionType.Authorization,
          amount: cart.totalPrice,
          interactionId: ecPayment.transactionId,
          timestamp: new Date().toISOString(),
          custom: {
            type: {
              typeId: 'type',
              key: getTransactionCustomTypeKey(),
            },
            fields: {
              easyCreditTechnicalTransactionId: ecPayment.technicalTransactionId,
              ...addressHashField(cart, options),
            },
          },
        },
      },
    ]);
    orphan.paymentId = undefined;

    if (transactionState === CTTransactionState.Failure) {
      throw new MultiErrorx([
        new ConnectorError({
          code: ErrorCode.TransactionNotSuccess,
          message: ecPayment.transactionInformation.decision.decisionOutcomeText,
          httpErrorStatus: 400,
        }),
      ]);
    }

    return mapCreatePaymentResponse(ecPayment, ctPayment);
  } catch (error: unknown) {
    log.error(`Error in ${options.express ? 'handleCreateExpressPayment' : 'handleCreatePayment'}`, error);

    // A failure before the first cart change leaves the cart untouched.
    if (shouldRestoreCart && cart) {
      await restoreAfterFailedCreate(cart, owned, orphan.paymentId);
    }

    throw error;
  }
};

const paymentTypeUnknownError = () =>
  new ConnectorError({
    code: ErrorCode.PaymentTypeUnknown,
    message:
      'easyCredit hat keine gültige Zahlungsart zur Transaktion geliefert. Die Zahlung kann nicht fortgesetzt werden.',
    httpErrorStatus: 502,
  });

const methodInfoActions = (paymentType: ECTransactionPaymentType): PaymentUpdateAction[] => [
  { action: 'setMethodInfoMethod', method: toPaymentMethod(paymentType) },
  { action: 'setMethodInfoName', name: { de: EASYCREDIT_PAYMENT_TYPE_LABELS[paymentType] } },
];

// Writes the method info, retrying once on a 409 version conflict.
const writeMethodInfo = async (payment: Payment, paymentType: ECTransactionPaymentType): Promise<Payment> => {
  try {
    return await updatePayment(payment, methodInfoActions(paymentType));
  } catch (error: unknown) {
    if ((error as Errorx).httpErrorStatus !== 409) {
      throw error;
    }
    return updatePayment(await getPaymentById(payment.id), methodInfoActions(paymentType));
  }
};

// Interest and total value only exist for installments; a field that is set but no longer wanted is removed.
const interestActions = (
  transaction: Transaction,
  ecPayment: ECGetPaymentResponse,
  finalType: ECTransactionPaymentType,
): PaymentUpdateAction[] => {
  const isInstallment = finalType === ECTransactionPaymentType.ECTransactionInstallmentPayment;
  const interest = ecPayment.decision.interest ?? undefined;
  const totalValue = ecPayment.decision.totalValue ?? undefined;
  const stored = transaction.custom?.fields ?? {};
  const fields = [
    { name: EASYCREDIT_INTEREST_FIELD, wanted: isInstallment ? interest : undefined },
    { name: EASYCREDIT_TOTAL_VALUE_FIELD, wanted: isInstallment ? totalValue : undefined },
  ];

  return fields
    .filter(({ name, wanted }) => stored[name] !== wanted)
    .map(({ name, wanted }) => ({
      action: 'setTransactionCustomField',
      transactionId: transaction.id,
      name,
      ...(wanted !== undefined && { value: wanted }),
    }));
};

// Best effort: deployments that did not run post-deploy yet lack the field definitions, and that must not break the summary.
const recordInterest = async (
  payment: Payment,
  ecPayment: ECGetPaymentResponse,
  finalType: ECTransactionPaymentType,
  latest: Payment = payment,
): Promise<void> => {
  try {
    const actions = interestActions(getTransaction(payment) as Transaction, ecPayment, finalType);

    if (actions.length > 0) {
      await updatePayment(latest, actions);
    }
  } catch (error: unknown) {
    log.warn('Failed to record the interest and total value on the transaction', { paymentId: payment.id, error });
  }
};

// Cart errors the shopper cannot outlast: the final type will not become valid for this cart.
const TRANSACTION_FAILING_CODES: string[] = [
  ErrorCode.InvalidAmount,
  ErrorCode.BillPaymentExcludedItems,
  ErrorCode.InstallmentPaymentExcludedItems,
  ErrorCode.CorporateCustomerNotAllowed,
  ErrorCode.AddressesUnmatched,
  ErrorCode.InvalidBillingAddress,
  ErrorCode.InvalidShippingAddress,
  ErrorCode.InvalidAddress,
  ErrorCode.InvalidCurrency,
];

// Everything else (stale webshop data, 5xx, unknown errors) may heal on a retry and must not fail the transaction.
const failsTransaction = (error: unknown): boolean =>
  error instanceof MultiErrorx && error.errors.every(({ code }) => TRANSACTION_FAILING_CODES.includes(code));

// The validation error is what the caller needs to see, so a failing cleanup is only logged.
const failTransactionQuietly = async (paymentId: string, expectedFrom?: CTTransactionState): Promise<void> => {
  try {
    await failTransaction(paymentId, expectedFrom);
  } catch (error: unknown) {
    log.error('Failed to fail the transaction after a failed validation', error);
  }
};

// The shopper switched to a type nobody validated for the cart; a definitive failure fails the transaction and frees the cart.
// Only an Initial transaction is failed: one that a concurrent authorize moved to Pending has its request in flight.
// An express cart before the return holds the placeholder, so it is checked like at create; the authorize checks the address.
const validateFinalType = async (payment: Payment, paymentType: ECTransactionPaymentType): Promise<void> => {
  const paymentId = payment.id;
  let enabled = false;

  try {
    assertPaymentTypeEnabled(paymentType);
    enabled = true;
    const cart = await getCartByPaymentId(paymentId);
    await validateCart(cart, paymentType, {
      express: isExpressPayment(payment) && isPlaceholderAddress(cart.shippingAddress),
    });
  } catch (error: unknown) {
    // A switched-off type is definitive; once it is enabled only the cart errors in the whitelist are.
    if (!enabled || failsTransaction(error)) {
      await failTransactionQuietly(paymentId, CTTransactionState.Initial);
    }
    throw error;
  }
};

// One log per problem: the unrecognised value has its own message, the absent-type messages are for a missing value.
// A bill payment that is about to be validated and authorized cannot go on without a usable type.
const reportUnusableType = (
  payment: Payment,
  stored: ECTransactionPaymentType,
  raw: string | undefined,
  status: ECTransactionStatus,
  isGated: boolean,
): void => {
  const isBill = stored === ECTransactionPaymentType.ECTransactionBillPayment;

  if (raw) {
    log.error('easyCredit sent an unknown payment type', { paymentId: payment.id, paymentType: raw, status });
  } else if (isBill) {
    log.error('easyCredit sent no payment type for a bill payment', { paymentId: payment.id, status });
  } else {
    log.warn('easyCredit sent no payment type, keeping the stored one', { paymentId: payment.id, stored, status });
  }
  if (isBill && isGated) {
    throw paymentTypeUnknownError();
  }
};

// The shopper can switch between installment and bill on the easyCredit page, so easyCredit holds the final type.
// Returns the final type, or the stored one when nothing is synced.
const syncPaymentType = async (
  payment: Payment,
  ecPayment: ECGetPaymentResponse,
): Promise<ECTransactionPaymentType> => {
  const stored = getPaymentType(payment);
  const status = ecPayment.status;
  const transactionState = getTransaction(payment)?.state;
  // Only here is a final type about to be validated and authorized; elsewhere a missing type must not block anything.
  const isGated = status === ECTransactionStatus.PREAUTHORIZED && transactionState === CTTransactionState.Initial;

  if (
    (status !== ECTransactionStatus.PREAUTHORIZED && status !== ECTransactionStatus.AUTHORIZED) ||
    transactionState === CTTransactionState.Failure
  ) {
    return stored;
  }

  // Trust boundary: an unrecognised value is treated like an absent one.
  const raw = ecPayment.transaction?.paymentType;
  const final = Object.values(ECTransactionPaymentType).includes(raw as ECTransactionPaymentType)
    ? (raw as ECTransactionPaymentType)
    : undefined;

  if (!final) {
    reportUnusableType(payment, stored, raw, status, isGated);
  }

  // Nothing to switch: an absent or unrecognised type keeps the stored one.
  if (!final || final === stored) {
    await recordInterest(payment, ecPayment, stored);
    return stored;
  }

  log.info('Payment type changed on the easyCredit page', { paymentId: payment.id, from: stored, to: final });

  // Only an unauthorized (Initial) transaction can still be failed; otherwise the type is just recorded.
  if (isGated) {
    await validateFinalType(payment, final);
    await recordInterest(payment, ecPayment, final, await writeMethodInfo(payment, final));
    return final;
  }

  let latest = payment;
  try {
    latest = await writeMethodInfo(payment, final);
  } catch (error: unknown) {
    log.warn('Failed to record the payment type, the payment is already authorized', {
      paymentId: payment.id,
      paymentType: final,
      error,
    });
  }
  await recordInterest(payment, ecPayment, final, latest);
  return final;
};

// The payment is already authorized, so a failing sync must neither change the outcome nor throw.
const syncPaymentTypeBestEffort = async (payment: Payment, ecPayment: ECGetPaymentResponse): Promise<void> => {
  try {
    await syncPaymentType(payment, ecPayment);
  } catch (error: unknown) {
    log.warn('Failed to sync the payment type of an authorized payment', { paymentId: payment.id, error });
  }
};

export const handleCreatePayment = async (
  cartId: string,
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
  customerRelationship: ECTransactionCustomerRelationship,
  paymentType: ECTransactionPaymentType = DEFAULT_PAYMENT_TYPE,
  sessionCartId?: string,
): Promise<PaymentResponse> =>
  createPaymentForCart(cartId, redirectLinks, paymentType, { express: false, sessionCartId }, customerRelationship);

// Express handlers take the cartId from the session, never from the request.
// Checked here too, so the shop hides the express buttons instead of failing on click.
export const handleExpressPaymentMethod = async (
  cartId: string | undefined,
  paymentType: ECTransactionPaymentType = DEFAULT_PAYMENT_TYPE,
): Promise<GetPaymentMethodResponse> => {
  const sessionCartId = assertSessionCart(cartId);
  await assertExpressConfigured();

  return handlePaymentMethod(sessionCartId, paymentType, { express: true });
};

export const handleCreateExpressPayment = async (
  cartId: string | undefined,
  redirectLinks: ECTransactionRedirectLinksWithoutAuthorizationCallback,
  paymentType: ECTransactionPaymentType = DEFAULT_PAYMENT_TYPE,
): Promise<PaymentResponse> =>
  createPaymentForCart(assertSessionCart(cartId), redirectLinks, paymentType, { express: true });

const toGetPaymentResponse = (
  ecPayment: ECGetPaymentResponse,
  paymentType: ECTransactionPaymentType,
  transaction: Transaction,
): GetPaymentResponse => {
  // The response schema serializes a JSON null number as 0 (interest 0 for a bill payment), so drop the nulls.
  const decision = ecPayment.decision
    ? (Object.fromEntries(
        Object.entries(ecPayment.decision).filter(([, value]) => value !== null),
      ) as GetPaymentResponse['decision'])
    : ecPayment.decision;

  return {
    ...ecPayment,
    decision,
    paymentType,
    amount: convertCentsToEur(transaction.amount.centAmount, transaction.amount.fractionDigits),
    webShopId: readConfiguration().easyCredit.webShopId,
  };
};

export const handleGetPayment = async (paymentId: string): Promise<GetPaymentResponse> => {
  try {
    const payment = await getPaymentById(paymentId);

    validatePayment(payment);
    validateTransaction(payment);

    const transaction = getTransaction(payment) as Transaction;
    const ecTechnicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;

    const ecPayment = await initEasyCreditClient().getPayment(ecTechnicalTransactionId);
    const paymentType = await syncPaymentType(payment, ecPayment);

    return toGetPaymentResponse(ecPayment, paymentType, transaction);
  } catch (error: unknown) {
    log.error('Error in getting summary Payment', error);
    throw error;
  }
};

const AUTHORIZATION_DECLINED_STATUSES = [ECTransactionStatus.DECLINED, ECTransactionStatus.EXPIRED];

const notPreauthorizedError = () =>
  new ConnectorError({
    code: ErrorCode.TransactionNotPreauthorized,
    message: 'You are not allow to authorize Easy Credit transaction without preauthorizing it first.',
    httpErrorStatus: 400,
  });

const paymentInProgressError = () =>
  new ConnectorError({
    code: ErrorCode.PaymentInProgress,
    message:
      'Es ist bereits eine easyCredit Zahlung offen. Bitte brechen Sie diese ab oder warten Sie einen Moment und versuchen Sie es erneut.',
    httpErrorStatus: 400,
  });

const notAuthorizedError = () =>
  new ConnectorError({
    code: ErrorCode.TransactionNotAuthorized,
    message: 'You are not allow to authorize a payment without EasyCredit Authorized transaction.',
    httpErrorStatus: 400,
  });

// commercetools does not enforce transitions on changeTransactionState, so the connector does.
const ALLOWED_TRANSITIONS: Partial<Record<CTTransactionState, CTTransactionState[]>> = {
  [CTTransactionState.Initial]: [CTTransactionState.Pending, CTTransactionState.Success, CTTransactionState.Failure],
  [CTTransactionState.Pending]: [CTTransactionState.Success, CTTransactionState.Failure],
};

type TransitionOutcome = 'changed' | 'alreadyInState' | 'refused';

// Sets the authorization transaction state, retrying once on a 409 version conflict.
// 'alreadyInState' when the freshly read transaction is in the requested state, 'refused' when the transition is not
// allowed or, with expectedFrom, when that transaction is in another state.
const transitionTransaction = async (
  paymentId: string,
  state: CTTransactionState,
  expectedFrom?: CTTransactionState,
): Promise<TransitionOutcome> => {
  for (let attempt = 0; ; attempt++) {
    const payment = await getPaymentById(paymentId);
    const transaction = getTransaction(payment) as Transaction;
    if (transaction.state === state) {
      return 'alreadyInState';
    }
    if (
      (expectedFrom && transaction.state !== expectedFrom) ||
      !ALLOWED_TRANSITIONS[transaction.state as CTTransactionState]?.includes(state)
    ) {
      log.warn('Refused an invalid transaction state transition', {
        paymentId,
        currentState: transaction.state,
        requestedState: state,
        expectedFrom,
      });
      return 'refused';
    }
    try {
      await updatePayment(payment, [{ action: 'changeTransactionState', transactionId: transaction.id, state }]);
      return 'changed';
    } catch (error: unknown) {
      if (attempt > 0 || (error as Errorx).httpErrorStatus !== 409) {
        throw error;
      }
    }
  }
};

// True when the transaction is in the requested state afterwards.
const setTransactionState = async (
  paymentId: string,
  state: CTTransactionState,
  expectedFrom?: CTTransactionState,
): Promise<boolean> => (await transitionTransaction(paymentId, state, expectedFrom)) !== 'refused';

// A Success transaction is never failed and its cart stays frozen for the order.
// With expectedFrom, a transaction that is in another state is left alone. An already failed one still gets its cart released.
const failTransaction = async (paymentId: string, expectedFrom?: CTTransactionState): Promise<void> => {
  const outcome = await transitionTransaction(paymentId, CTTransactionState.Failure, expectedFrom);
  if (outcome === 'refused') {
    return;
  }
  try {
    await releaseCartOfEndedAttempt(await getPaymentById(paymentId));
  } catch (error: unknown) {
    log.error('Error in unfreezing cart after failed authorization', error);
  }
};

// Live observation: easyCredit invalidates an older transaction once a newer one exists (its payment page then shows
// error 410). The status of the transaction lookup for such a transaction is not verified yet, so 404 and 410 both count.
const isGoneAtEasyCredit = (error: unknown): boolean => {
  const status = (error as Partial<Errorx> | undefined)?.httpErrorStatus;
  return status === 404 || status === 410;
};

// easyCredit answers the lookup of a transaction 30 minutes after the last activity (shopper or PATCH) with this error,
// not with the status EXPIRED. An expired transaction can't be authorized anymore, so it is safe to cancel.
const isExpiredECTransactionError = (error: unknown): boolean => {
  const fields =
    error instanceof Errorx ? (error.fields as { title?: unknown; violations?: unknown } | undefined) : undefined;
  const expired =
    fields?.title === 'CONSTRAINT_VIOLATION' &&
    Array.isArray(fields.violations) &&
    fields.violations.some((violation: { field?: string }) => violation.field === 'decision');

  if (expired) {
    // Only seen in the sandbox so far; log so production confirms easyCredit uses it for expiry only.
    log.warn('easyCredit no longer finds the transaction, treating it as expired', { error });
  }

  return expired;
};

const isEndedAtEasyCredit = (error: unknown): boolean =>
  isGoneAtEasyCredit(error) || isExpiredECTransactionError(error);

// Throws when the attempt may still become an order, returns true when it can be discarded.
const isStaleAttempt = async (payment: Payment): Promise<boolean> => {
  const transaction = getTransaction(payment);

  if (!transaction || transaction.state === CTTransactionState.Failure) {
    return false;
  }
  if (transaction.state !== CTTransactionState.Initial) {
    throw paymentInProgressError();
  }

  const technicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;
  let ecPayment: ECGetPaymentResponse;
  try {
    ecPayment = await initEasyCreditClient().getPayment(
      technicalTransactionId,
      AbortSignal.timeout(EASYCREDIT_CALLBACK_LOOKUP_TIMEOUT_MS),
    );
  } catch (error: unknown) {
    if (isEndedAtEasyCredit(error)) {
      return true;
    }
    log.warn('Could not check the earlier easyCredit attempt, refusing a new one', { paymentId: payment.id, error });
    throw paymentInProgressError();
  }

  if (ecPayment.status === ECTransactionStatus.AUTHORIZED) {
    throw paymentInProgressError();
  }
  return true;
};

// The shopper switched the payment type in the shop checkout while the cart still holds an earlier attempt.
// Pass 1 only reads, so a refusal mutates nothing; pass 2 fails the stale transactions and replaces them in one cart update.
// A placeholder added for a discarded express attempt stays and passes to the new attempt. A cart the shop froze is
// refrozen with its strategy, a cart a discarded attempt froze stays Active.
const discardStaleAttempts = async (cart: Cart): Promise<{ cart: Cart; inherited: ConnectorCartChanges }> => {
  const discardedPayments: Payment[] = [];

  for (const { id } of cart.paymentInfo?.payments ?? []) {
    const payment = await getPaymentById(id);

    if (isEasyCreditPayment(payment) && (await isStaleAttempt(payment))) {
      discardedPayments.push(payment);
    }
  }

  const discarded = discardedPayments.map(({ id }) => id);
  const discardedChanges = discardedPayments.map(getConnectorCartChanges);

  if (discarded.length === 0) {
    return { cart, inherited: { placeholder: false } };
  }

  for (const id of discarded) {
    // The attempt is no longer Initial (e.g. its authorization was written Pending), so it is no longer ours to remove.
    // Residual window: the authorize flow writes Pending only after its POST, so an attempt can still be Initial while
    // the request is out. It is then discarded here and handleAuthorizeECPayment logs EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED.
    if (!(await setTransactionState(id, CTTransactionState.Failure, CTTransactionState.Initial))) {
      throw paymentInProgressError();
    }
  }

  const isFrozen = cart.cartState === CTCartState.Frozen;
  // A freeze of a discarded attempt is released; only a freeze of the shop is restored.
  const refreeze = isFrozen && !discardedPayments.some(ownsCartFreeze);

  const updated = await updateCart(cart, [
    ...(isFrozen ? [{ action: 'unfreezeCart' as const }] : []),
    ...discarded.map((id) => ({ action: 'removePayment' as const, payment: { typeId: 'payment' as const, id } })),
    ...(refreeze ? [{ action: 'freezeCart' as const, strategy: cart.freezeStrategy }] : []),
  ]);

  // The new attempt takes over what is still on the cart, so its own cleanup removes it.
  const methodId = updated.shippingInfo?.shippingMethod?.id;

  return {
    cart: updated,
    inherited: {
      placeholder:
        discardedChanges.some(({ placeholder }) => placeholder) && isPlaceholderAddress(updated.shippingAddress),
      shippingMethodId: discardedChanges.some(({ shippingMethodId }) => !!methodId && shippingMethodId === methodId)
        ? methodId
        : undefined,
    },
  };
};

const DIVERGENCE_LOG = 'EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS';

// easyCredit authorized the payment but commercetools will not say Success: needs manual follow-up.
const logDivergence = (paymentId: string, technicalTransactionId: string, reason: string) =>
  log.error(`${DIVERGENCE_LOG}: easyCredit is AUTHORIZED but the commercetools transaction is not Success`, {
    paymentId,
    technicalTransactionId,
    reason,
  });

const getEcCents = (ecPayment: ECGetPaymentResponse): number | undefined => {
  const ecValue = ecPayment.transaction?.orderDetails?.orderValue ?? ecPayment.decision?.orderValue;
  return typeof ecValue === 'number' ? eurToCents(ecValue) : undefined;
};

const failWithAmountMismatch = async (
  paymentId: string,
  detail: string,
  expectedFrom?: CTTransactionState,
): Promise<never> => {
  await failTransaction(paymentId, expectedFrom);
  throw new ConnectorError({
    code: ErrorCode.AmountMismatch,
    message: 'Der Warenkorb wurde nach der Zahlungsfreigabe geaendert. Die Zahlung wurde abgebrochen.',
    httpErrorStatus: 400,
    privateMessage: `AmountMismatch: ${detail}`,
  });
};

// Before the authorization request: the cart must still be frozen, cart, transaction and easyCredit amounts must agree
// and the line items must be the ones easyCredit holds. Returns the cart it read. With expectedFrom, only a transaction
// that is still in that state is failed.
const assertAmountMatches = async (
  paymentId: string,
  ecPayment: ECGetPaymentResponse,
  expectedFrom?: CTTransactionState,
): Promise<Cart> => {
  const cart = await getCartByPaymentId(paymentId);
  const transaction = getTransaction(await getPaymentById(paymentId)) as Transaction;
  const ecCents = getEcCents(ecPayment);

  // A concurrent cancel or authorize moved the transaction: send no authorization request for it.
  if (expectedFrom && transaction.state !== expectedFrom) {
    throw notPreauthorizedError();
  }

  const itemsMatch = matchesECCartItems(cart, ecPayment.transaction?.orderDetails?.shoppingCartInformation);

  if (
    cart.cartState !== CTCartState.Frozen ||
    ecCents === undefined ||
    cart.totalPrice.centAmount !== transaction.amount.centAmount ||
    cart.totalPrice.centAmount !== ecCents ||
    !itemsMatch
  ) {
    await failWithAmountMismatch(
      paymentId,
      `cart ${cart.cartState} ${cart.totalPrice.centAmount}, transaction ${transaction.amount.centAmount}, easyCredit ${ecCents}${itemsMatch ? '' : ', items differ'}`,
      expectedFrom,
    );
  }

  return cart;
};

// Once easyCredit authorized, the default mode has already answered 204: the shop may have ordered or deleted the cart.
// A deleted cart leaves transaction against easyCredit, which the pre-request check tied to the frozen cart.
const assertAuthorizedAmountMatches = async (paymentId: string, ecPayment: ECGetPaymentResponse): Promise<void> => {
  const cart = await getCartByPaymentId(paymentId).catch((error: unknown) => {
    if ((error as Partial<Errorx>)?.code === ErrorCode.CartNotFound) {
      return undefined;
    }
    throw error;
  });
  const transaction = getTransaction(await getPaymentById(paymentId)) as Transaction;
  const ecCents = getEcCents(ecPayment);
  const cartMatches =
    !cart ||
    ((cart.cartState === CTCartState.Frozen || cart.cartState === CTCartState.Ordered) &&
      cart.totalPrice.centAmount === transaction.amount.centAmount);

  if (!cartMatches || ecCents === undefined || transaction.amount.centAmount !== ecCents) {
    const cartDetail = cart ? `${cart.cartState} ${cart.totalPrice.centAmount}` : 'missing';
    await failWithAmountMismatch(
      paymentId,
      `cart ${cartDetail}, transaction ${transaction.amount.centAmount}, easyCredit ${ecCents}`,
    );
  }
};

// The cart stayed editable since init, so items, limits and addresses are checked again for the final type; express
// skipped the address checks at init. Only fails an Initial transaction, so a concurrent authorize that wrote Pending
// keeps its attempt.
const assertCartRulesHold = async (
  paymentId: string,
  cart: Cart,
  paymentType: ECTransactionPaymentType,
): Promise<void> => {
  try {
    await validateCart(cart, paymentType);
  } catch (error: unknown) {
    if (failsTransaction(error)) {
      await failTransactionQuietly(paymentId, CTTransactionState.Initial);
    }
    throw error;
  }
};

// Keeps the cart as checked while the authorization request is out. Returns whether the connector owns the freeze.
// commercetools refuses to freeze a cart without shipping address, and such a cart fails the cart rules.
const freezeForAuthorization = async (paymentId: string, paymentType: ECTransactionPaymentType): Promise<boolean> => {
  const cart = await getCartByPaymentId(paymentId);
  const payment = await getPaymentById(paymentId);

  if (cart.cartState === CTCartState.Frozen) {
    // A concurrent call is releasing its freeze: this freeze is not the shop's, and the cart is about to be Active.
    if (getTransaction(payment)?.custom?.fields?.[EASYCREDIT_CART_FROZEN_FIELD] === false) {
      throw authorizationTimeoutError();
    }
    return ownsCartFreeze(payment);
  }

  // Marked first: a freeze without the mark would later count as the shop's.
  await setCartFrozenFlag(payment, true);

  try {
    await updateCart(cart, [{ action: 'freezeCart' }]);
  } catch (error: unknown) {
    if ((error as Partial<Errorx>)?.httpErrorStatus === 400) {
      await assertCartRulesHold(paymentId, cart, paymentType);
    }
    throw error;
  }

  return true;
};

const anotherAttemptHoldsFreeze = async (cart: Cart, paymentId: string): Promise<boolean> => {
  for (const { id } of cart.paymentInfo?.payments ?? []) {
    if (id !== paymentId) {
      const other = await getPaymentById(id);
      const state = getTransaction(other)?.state;

      if (
        isEasyCreditPayment(other) &&
        (state === CTTransactionState.Pending || state === CTTransactionState.Success)
      ) {
        return true;
      }
    }
  }

  return false;
};

// Clearing the mark first loses against a concurrent markAuthorizationSent, which then sends no request.
const releaseOwnedFreeze = async (payment: Payment, cart: Cart): Promise<void> => {
  let released: Payment;
  try {
    released = await setCartFrozenFlag(payment, false);
  } catch (error: unknown) {
    if ((error as Partial<Errorx>)?.httpErrorStatus === 409) {
      log.warn('A concurrent call changed the attempt, keeping the cart frozen', { paymentId: payment.id });
      return;
    }
    throw error;
  }

  try {
    await updateCart(cart, [{ action: 'unfreezeCart' }]);
  } catch (error: unknown) {
    // Without the mark, the next attempt would keep this freeze as the shop's.
    await setCartFrozenFlag(released, true).catch((restoreError: unknown) =>
      log.warn('Could not restore the freeze mark', { paymentId: payment.id, error: restoreError }),
    );
    throw error;
  }

  // A 409 means a concurrent call froze the cart again and holds the mark.
  await setCartFrozenFlag(released, undefined).catch((error: unknown) =>
    log.warn('Could not remove the freeze mark', { paymentId: payment.id, error }),
  );
};

// A retryable failure before the request keeps the attempt open, so the shopper can edit the cart again. A Pending or
// authorized attempt on the same cart keeps the freeze for its order.
const unfreezeCartOfOpenAttempt = async (paymentId: string): Promise<void> => {
  try {
    const payment = await getPaymentById(paymentId);
    const state = getTransaction(payment)?.state;

    // A cancel that ran before the freeze found the cart Active, so the attempt's freeze is released here.
    if (state === CTTransactionState.Failure && ownsCartFreeze(payment)) {
      await releaseCartOfEndedAttempt(payment);
      return;
    }

    if (state !== CTTransactionState.Initial || !ownsCartFreeze(payment) || isAuthorizationSent(payment)) {
      return;
    }

    const cart = await findCartByPaymentId(paymentId);

    if (cart?.cartState === CTCartState.Frozen && !(await anotherAttemptHoldsFreeze(cart, paymentId))) {
      await releaseOwnedFreeze(payment, cart);
    }
  } catch (error: unknown) {
    log.warn('Could not unfreeze the cart of the open attempt', { paymentId, error });
  }
};

// Claims the attempt right before the request. A release that cleared the mark first wins, and no request is sent.
const markAuthorizationSent = async (paymentId: string, owned: boolean): Promise<void> => {
  for (let attempt = 0; ; attempt++) {
    const payment = await getPaymentById(paymentId);

    if (isAuthorizationSent(payment)) {
      return;
    }
    // A cancel or discard failed the attempt after the checks; the version lock turns a later one into a 409.
    if (getTransaction(payment)?.state !== CTTransactionState.Initial) {
      throw notPreauthorizedError();
    }
    if (owned && !ownsCartFreeze(payment)) {
      throw authorizationTimeoutError();
    }

    try {
      await updatePayment(payment, [
        {
          action: 'setTransactionCustomField',
          transactionId: (getTransaction(payment) as Transaction).id,
          name: EASYCREDIT_AUTHORIZATION_SENT_FIELD,
          value: true,
        },
      ]);
      return;
    } catch (error: unknown) {
      if (attempt > 0 || (error as Partial<Errorx>)?.httpErrorStatus !== 409) {
        throw error;
      }
    }
  }
};

// easyCredit is AUTHORIZED here: any failure of the check or the Success write is logged once, then rethrown.
const finalizeSuccess = async (
  paymentId: string,
  technicalTransactionId: string,
  ecPayment: ECGetPaymentResponse,
): Promise<void> => {
  try {
    // An overlapping flow may have finished already; the cart can be Ordered by now.
    const current = getTransaction(await getPaymentById(paymentId)) as Transaction;
    if (current.state === CTTransactionState.Success) {
      return;
    }
    await assertAuthorizedAmountMatches(paymentId, ecPayment);
    if (!(await setTransactionState(paymentId, CTTransactionState.Success))) {
      throw notAuthorizedError();
    }
  } catch (error: unknown) {
    const reason = error instanceof Errorx && error.privateMessage ? error.privateMessage : (error as Error)?.message;
    logDivergence(paymentId, technicalTransactionId, reason ?? String(error));
    throw error;
  }
};

// Network errors, aborts and HTTP 5xx/408/429 are worth another poll; other 4xx will not heal by waiting.
const isTransientPollError = (error: unknown): boolean => {
  const { httpErrorStatus } = error as Partial<Errorx>;
  if (typeof httpErrorStatus !== 'number') {
    return true;
  }
  return httpErrorStatus >= 500 || httpErrorStatus === 408 || httpErrorStatus === 429;
};

const authorizationTimeoutError = () =>
  new ConnectorError({
    code: ErrorCode.AuthorizationTimeout,
    message: 'Die Autorisierung bei easyCredit ist noch nicht abgeschlossen. Bitte spaeter erneut versuchen.',
    httpErrorStatus: 504,
  });

const pollUntilAuthorized = async (paymentId: string, technicalTransactionId: string, deadline: number) => {
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw authorizationTimeoutError();
    }
    const ecPayment = await initEasyCreditClient()
      .getPayment(technicalTransactionId, AbortSignal.timeout(remaining))
      .catch((error: unknown) => {
        if (!isTransientPollError(error)) {
          throw error;
        }
        log.warn('Polling EasyCredit authorization failed, retrying', error);
        return undefined;
      });
    if (ecPayment?.status === ECTransactionStatus.AUTHORIZED) {
      return await finalizeSuccess(paymentId, technicalTransactionId, ecPayment);
    }
    if (ecPayment && AUTHORIZATION_DECLINED_STATUSES.includes(ecPayment.status)) {
      await failTransaction(paymentId);
      throw notPreauthorizedError();
    }
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(EASYCREDIT_AUTHORIZATION_POLL_INTERVAL_MS, deadline - Date.now())),
    );
  }
};

const decisionNotPositiveError = () =>
  new ConnectorError({
    code: ErrorCode.DecisionNotPositive,
    message: 'easyCredit hat die Finanzierung nicht bestätigt. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
  });

const transactionExpiredError = () =>
  new ConnectorError({
    code: ErrorCode.TransactionExpired,
    message: 'Die easyCredit Zahlung ist abgelaufen. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
  });

const amountIncreaseNotPossibleError = (cause: unknown) =>
  new ConnectorError({
    code: ErrorCode.AmountIncreaseNotPossible,
    message:
      'Der Betrag ist gestiegen und kann bei easyCredit nicht erhöht werden. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
    privateMessage: (cause as Partial<Errorx>)?.message,
  });

const shippingMethodNotChangeableError = () =>
  new ConnectorError({
    code: ErrorCode.ShippingMethodNotChangeable,
    message:
      'Die Versandart kann für diesen Warenkorb nicht geändert werden. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
  });

const expressAddressNotSentError = () =>
  new ConnectorError({
    code: ErrorCode.InvalidShippingAddress,
    message: 'easyCredit hat keine Lieferadresse übermittelt. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
  });

const expressAddressMismatchError = () =>
  new ConnectorError({
    code: ErrorCode.ExpressAddressMismatch,
    message:
      'Die Adresse weicht von der bei easyCredit angegebenen Adresse ab. Bitte starten Sie die easyCredit Zahlung erneut.',
    httpErrorStatus: 400,
  });

const addressChangedError = () =>
  new ConnectorError({
    code: ErrorCode.AddressChangedAfterApproval,
    message:
      'Ihre Adresse wurde nach der Zahlungsfreigabe geändert. Bitte starten Sie die Zahlung mit easyCredit erneut.',
    httpErrorStatus: 400,
  });

const noShippingMethodError = () =>
  new ConnectorError({
    code: ErrorCode.NoShippingMethod,
    message: 'Für die Lieferadresse ist keine Versandart verfügbar.',
    httpErrorStatus: 400,
  });

const shippingModeNotSupportedError = () =>
  new ConnectorError({
    code: ErrorCode.ExpressShippingModeNotSupported,
    message: 'Express checkout supports carts with a single shipping address only.',
    httpErrorStatus: 400,
  });

// The shopper has to start the easyCredit payment again: an Initial transaction fails and the cart is unfrozen.
const abandonExpress = async (paymentId: string, error: unknown): Promise<never> => {
  await failTransactionQuietly(paymentId, CTTransactionState.Initial);
  throw error;
};

const ADDRESS_FIELDS = [
  'address',
  'additionalAddressInformation',
  'zip',
  'city',
  'country',
  'firstName',
  'lastName',
] as const;

const normalize = (value: string): string => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// Compared in the easyCredit format, so a street split differently into name and number still matches.
const isSameAddress = (a: BaseAddress, b: BaseAddress): boolean => {
  const mappedA = mapAddress(a);
  const mappedB = mapAddress(b);

  return ADDRESS_FIELDS.every((field) => normalize(mappedA[field]) === normalize(mappedB[field]));
};

// easyCredit asks for one address on its page, and the cart gets it as shipping and billing address, so a different
// invoice address must not be dropped silently. Missing names on either side fall back to the customer's.
const getExpressAddress = (ecPayment: ECGetPaymentResponse): BaseAddress => {
  const { shippingAddress, invoiceAddress } = ecPayment.transaction?.orderDetails ?? {};
  const customer = ecPayment.transaction?.customer;

  if (!shippingAddress?.address || !shippingAddress.country) {
    throw expressAddressNotSentError();
  }

  const address = mapECAddressToCTAddress(shippingAddress, customer);

  if (invoiceAddress?.address && !isSameAddress(address, mapECAddressToCTAddress(invoiceAddress, customer))) {
    throw new MultiErrorx([addressesUnmatchedError({ webShopId: readConfiguration().easyCredit.webShopId })]);
  }

  return address;
};

// Checked before the cart update: commercetools rejects an address it has no tax rate for.
const assertExpressAddressValid = (address: BaseAddress): void => {
  const errors: Errorx[] = [];

  validateAddresses(address, address, { webShopId: readConfiguration().easyCredit.webShopId }, errors);

  if (errors.length > 0) {
    throw new MultiErrorx(errors);
  }
};

// Picked for the easyCredit country before the cart changes, so a definitive failure leaves the shopper's data off it.
const chooseExpressShippingMethod = async (paymentId: string, cart: Cart, country: string): Promise<ShippingMethod> => {
  const matching = await getMatchingShippingMethods(cart, country);
  const currentId = cart.shippingInfo?.shippingMethod?.id;
  const chosen = pickShippingMethod(matching, currentId);

  if (!chosen) {
    return abandonExpress(paymentId, noShippingMethodError());
  }
  // A cart the shop froze with HardFreeze rejects setShippingMethod (it accepts the address and email).
  if (cart.freezeStrategy === 'HardFreeze' && chosen.id !== currentId) {
    return abandonExpress(paymentId, shippingMethodNotChangeableError());
  }

  return chosen;
};

// A logged-in customer keeps the account email and address book; a guest only gets the easyCredit email on the cart,
// nothing is looked up or merged by it. The method is set again even if unchanged, as only that recalculates the rate.
// A 400 would repeat on every retry, so it abandons; a 409 can be retried.
// A swapped method is recorded first: a retried return finds it on the cart and could not tell it was the connector's.
const applyExpressCustomerData = async (
  payment: Payment,
  cart: Cart,
  address: BaseAddress,
  email: string | undefined,
  shippingMethod: ShippingMethod,
): Promise<{ cart: Cart; payment: Payment }> => {
  const recordedMethodId = payment.custom?.fields?.[EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD] as string | undefined;
  const swapsMethod = shippingMethod.id !== cart.shippingInfo?.shippingMethod?.id;
  const current = swapsMethod ? await recordExpressShippingMethod(payment, shippingMethod.id) : payment;

  const actions: CartUpdateAction[] = [
    { action: 'setShippingAddress', address },
    { action: 'setBillingAddress', address },
    ...(!cart.customerId && email ? [{ action: 'setCustomerEmail' as const, email }] : []),
    ...(cart.freezeStrategy === 'HardFreeze'
      ? []
      : [
          {
            action: 'setShippingMethod' as const,
            shippingMethod: { typeId: 'shipping-method' as const, id: shippingMethod.id },
          },
        ]),
  ];

  try {
    return { cart: await updateCart(cart, actions), payment: current };
  } catch (error: unknown) {
    if ((error as Partial<Errorx>)?.httpErrorStatus !== 400) {
      throw error;
    }
    // Only a 400 surely left the cart as it was; after a 409 or 5xx another return or this one may have set the method.
    if (swapsMethod) {
      await restoreExpressShippingMethod(current, recordedMethodId);
    }
    return abandonExpress(payment.id, error);
  }
};

const setExpressShippingMethodField = (payment: Payment, shippingMethodId: string | undefined) =>
  updatePayment(payment, [
    { action: 'setCustomField', name: EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD, value: shippingMethodId },
  ]);

// A method the return swaps in is the connector's choice too. A 409 is retried once on the new version; any other
// failure ends the return before the cart changes, so a retry records it again.
const recordExpressShippingMethod = async (payment: Payment, shippingMethodId: string): Promise<Payment> => {
  try {
    return await setExpressShippingMethodField(payment, shippingMethodId);
  } catch (error: unknown) {
    if ((error as Partial<Errorx>)?.httpErrorStatus !== 409) {
      throw error;
    }
  }
  const current = await getPaymentById(payment.id);
  if (current.custom?.fields?.[EASYCREDIT_EXPRESS_SHIPPING_METHOD_FIELD] === shippingMethodId) {
    return current;
  }
  return setExpressShippingMethodField(current, shippingMethodId);
};

// The cart kept its method, so a release must still find the one recorded before. Best effort.
const restoreExpressShippingMethod = async (payment: Payment, shippingMethodId: string | undefined): Promise<void> => {
  try {
    await setExpressShippingMethodField(payment, shippingMethodId);
  } catch (error: unknown) {
    log.warn('Could not restore the recorded express shipping method', { paymentId: payment.id, error });
  }
};

// commercetools cannot change a transaction amount, so the Initial one is failed and replaced in one update.
const replaceAuthorization = async (payment: Payment, cart: Cart): Promise<Payment> => {
  const current = getTransaction(payment) as Transaction;
  const amount = { centAmount: cart.totalPrice.centAmount, currencyCode: cart.totalPrice.currencyCode };

  return updatePayment(payment, [
    { action: 'changeTransactionState', transactionId: current.id, state: CTTransactionState.Failure },
    {
      action: 'addTransaction',
      transaction: {
        type: CTTransactionType.Authorization,
        state: CTTransactionState.Initial,
        amount,
        interactionId: current.interactionId,
        timestamp: new Date().toISOString(),
        custom: current.custom && {
          type: { typeId: 'type', id: current.custom.type.id },
          fields: current.custom.fields,
        },
      },
    },
    { action: 'changeAmountPlanned', amount },
  ]);
};

// easyCredit's PATCH answer for a bill payment still carries installment values, which its lookup does not report.
const toDecision = (summary: ECTransactionSummary, paymentType: ECTransactionPaymentType): ECTransactionSummary =>
  paymentType === ECTransactionPaymentType.ECTransactionBillPayment
    ? {
        ...summary,
        interest: null,
        totalValue: summary.orderValue,
        numberOfInstallments: 1,
        installment: undefined,
        lastInstallment: undefined,
      }
    : summary;

const withSummary = (
  ecPayment: ECGetPaymentResponse,
  summary: ECTransactionSummary,
  paymentType: ECTransactionPaymentType,
): ECGetPaymentResponse => ({
  ...ecPayment,
  decision: toDecision(summary, paymentType),
  transaction: {
    ...ecPayment.transaction,
    orderDetails: { ...ecPayment.transaction.orderDetails, orderValue: summary.orderValue },
  },
});

const isAmountInSync = (cart: Cart, ecPayment: ECGetPaymentResponse, payment: Payment): boolean =>
  cart.totalPrice.centAmount === getEcCents(ecPayment) &&
  cart.totalPrice.centAmount === (getTransaction(payment) as Transaction).amount.centAmount;

// 408, 409 and 429 say nothing about the attempt itself, so a retry may still succeed.
const TRANSIENT_UPDATE_STATUSES = [408, 409, 429];

// A rejected PATCH (easyCredit allows no increase) or a decision that is not POSITIVE abandons the attempt. Without an
// answer easyCredit may have changed the amount, so the attempt stays and a retry reads it.
const patchExpressAmount = async (
  payment: Payment,
  cart: Cart,
  ecPayment: ECGetPaymentResponse,
  paymentType: ECTransactionPaymentType,
  signal?: AbortSignal,
): Promise<ECGetPaymentResponse> => {
  const transaction = getTransaction(payment) as Transaction;
  const technicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;
  const isIncrease = cart.totalPrice.centAmount > (getEcCents(ecPayment) ?? 0);
  const update = mapCTCartToECUpdate(cart);
  let summary: ECTransactionSummary;

  try {
    summary = await initEasyCreditClient().updatePayment(technicalTransactionId, update, signal);
  } catch (error: unknown) {
    const status = (error as Partial<Errorx>)?.httpErrorStatus;
    if (error instanceof ECOutcomeUnknownError || TRANSIENT_UPDATE_STATUSES.includes(status as number)) {
      throw error;
    }
    const rejected = isIncrease && status === 400;
    return abandonExpress(payment.id, rejected ? amountIncreaseNotPossibleError(error) : error);
  }

  log.info('Updated the easyCredit transaction to the cart total', {
    paymentId: payment.id,
    orderValue: summary.orderValue,
    decisionOutcome: summary.decisionOutcome,
  });

  if (summary.decisionOutcome !== ECTransactionDecision.POSITIVE) {
    return abandonExpress(payment.id, decisionNotPositiveError());
  }

  // easyCredit now holds the sent items, which the pre-request check compares with the cart.
  const patched = withSummary(ecPayment, summary, paymentType);
  return {
    ...patched,
    transaction: {
      ...patched.transaction,
      orderDetails: { ...patched.transaction.orderDetails, shoppingCartInformation: update.shoppingCartInformation },
    },
  };
};

// Shipping costs and cart changes move the total after the decision. easyCredit finances the cart total (the cart
// has no interest line), so the transaction follows it, and easyCredit answers the PATCH with a new decision.
// commercetools errors keep the attempt: a retry finds easyCredit updated and only replaces the transaction.
// The cart must be validated before.
const syncExpressAmount = async (
  payment: Payment,
  cart: Cart,
  ecPayment: ECGetPaymentResponse,
  paymentType: ECTransactionPaymentType,
  signal?: AbortSignal,
): Promise<{ ecPayment: ECGetPaymentResponse; payment: Payment }> => {
  if (isAmountInSync(cart, ecPayment, payment)) {
    return { ecPayment, payment };
  }
  assertExpressAttemptInitial(payment);

  const updated =
    cart.totalPrice.centAmount === getEcCents(ecPayment)
      ? ecPayment
      : await patchExpressAmount(payment, cart, ecPayment, paymentType, signal);

  const synced =
    (getTransaction(payment) as Transaction).amount.centAmount === cart.totalPrice.centAmount
      ? payment
      : await replaceAuthorization(payment, cart);
  await recordInterest(synced, updated, paymentType);

  return { ecPayment: updated, payment: synced };
};

// Limits, blacklist, addresses and private customer for the final type; a failure the shopper cannot outlast abandons.
const validateExpressCart = async (paymentId: string, cart: Cart, paymentType: ECTransactionPaymentType) => {
  try {
    await validateCart(cart, paymentType);
  } catch (error: unknown) {
    if (failsTransaction(error)) {
      await abandonExpress(paymentId, error);
    }
    throw error;
  }
};

// Checked on every fresh read: a concurrent cancel or authorize may have moved the attempt on, and a version-locked
// write on that read would still succeed.
const assertExpressAttemptInitial = (payment: Payment): void => {
  if (getTransaction(payment)?.state !== CTTransactionState.Initial) {
    throw notPreauthorizedError();
  }
};

// Ownership comes from the session: the payment must be attached to the session cart.
const getExpressPayment = async (cart: Cart, paymentId: string): Promise<Payment> => {
  if (!cart.paymentInfo?.payments.some(({ id }) => id === paymentId)) {
    throw new ConnectorError({
      code: ErrorCode.InvalidSession,
      message: 'The payment does not belong to the cart of the session.',
      httpErrorStatus: 400,
    });
  }

  const payment = await getPaymentById(paymentId);

  validatePayment(payment);
  validateTransaction(payment);

  if (!isExpressPayment(payment)) {
    throw new ConnectorError({
      code: ErrorCode.NotExpressPayment,
      message: 'The payment was not started as express checkout.',
      httpErrorStatus: 400,
    });
  }
  assertExpressAttemptInitial(payment);

  return payment;
};

const EXPRESS_ABANDONED_STATUSES = [ECTransactionStatus.OPEN, ECTransactionStatus.DECLINED];

// Like the official plugins, an attempt easyCredit can no longer authorize is abandoned, so the shopper can start again.
const getExpressECPayment = async (
  paymentId: string,
  technicalTransactionId: string,
  signal?: AbortSignal,
): Promise<ECGetPaymentResponse> => {
  const ecPayment = await initEasyCreditClient()
    .getPayment(technicalTransactionId, signal)
    .catch(async (error: unknown) => {
      if (isEndedAtEasyCredit(error)) {
        await abandonExpress(paymentId, transactionExpiredError());
      }
      throw error;
    });

  if (ecPayment.status === ECTransactionStatus.EXPIRED) {
    await abandonExpress(paymentId, transactionExpiredError());
  }

  return ecPayment;
};

// The shopper is back from the easyCredit page: take over email and address, set the shipping method and bring the
// transaction to the new total. Definitive failures abandon the attempt, transient ones can be retried.
export const handleExpressReturn = async (
  cartId: string | undefined,
  paymentId: string,
): Promise<GetPaymentResponse> => {
  let cart = await getCartById(assertSessionCart(cartId));
  let payment = await getExpressPayment(cart, paymentId);
  const transaction = getTransaction(payment) as Transaction;
  const technicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;
  let ecPayment = await getExpressECPayment(paymentId, technicalTransactionId);

  if (EXPRESS_ABANDONED_STATUSES.includes(ecPayment.status)) {
    await abandonExpress(paymentId, notPreauthorizedError());
  }
  if (ecPayment.status !== ECTransactionStatus.PREAUTHORIZED) {
    throw notPreauthorizedError();
  }
  if (ecPayment.decision?.decisionOutcome !== ECTransactionDecision.POSITIVE) {
    await abandonExpress(paymentId, decisionNotPositiveError());
  }
  if (cart.shippingMode === 'Multiple') {
    await abandonExpress(paymentId, shippingModeNotSupportedError());
  }

  let address: BaseAddress;
  try {
    address = getExpressAddress(ecPayment);
    assertExpressAddressValid(address);
  } catch (error: unknown) {
    return await abandonExpress(paymentId, error);
  }

  const shippingMethod = await chooseExpressShippingMethod(paymentId, cart, address.country);
  ({ cart, payment } = await applyExpressCustomerData(
    payment,
    cart,
    address,
    ecPayment.transaction?.customer?.contact?.email,
    shippingMethod,
  ));

  // After the cart update: a type switch on the easyCredit page is validated against the real address.
  const paymentType = await syncPaymentType(payment, ecPayment);
  await validateExpressCart(paymentId, cart, paymentType);
  payment = await getPaymentById(paymentId);
  assertExpressAttemptInitial(payment);

  ({ ecPayment, payment } = await syncExpressAmount(payment, cart, ecPayment, paymentType));

  return toGetPaymentResponse(ecPayment, paymentType, getTransaction(payment) as Transaction);
};

// easyCredit cannot change the address of a transaction, so the order must go to the one the shopper entered there.
const assertExpressAddressOnCart = async (paymentId: string, cart: Cart, address: BaseAddress): Promise<void> => {
  const shippingAddress = getShippingAddress(cart);
  if (
    !cart.billingAddress ||
    !shippingAddress ||
    !isSameAddress(cart.billingAddress, address) ||
    !isSameAddress(shippingAddress, address)
  ) {
    await abandonExpress(paymentId, expressAddressMismatchError());
  }
};

// Regular payments: the authorize compares the cart with what create sent. easyCredit's own address can differ, as it
// corrects addresses (for example the postal code), so it is not the reference.
const addressHash = (address: Address | undefined): string =>
  createHash('sha256')
    .update(ADDRESS_FIELDS.map((field) => normalize(address ? mapAddress(address)[field] : '')).join('\n'))
    .digest('hex')
    .slice(0, 16);

// Stored on the transaction at create as "<billing>:<shipping>".
export const cartAddressHash = (cart: Cart): string =>
  `${addressHash(cart.billingAddress)}:${addressHash(getShippingAddress(cart))}`;

// Express payments get their address from easyCredit after create, so they carry no hash.
const addressHashField = (cart: Cart, options: CheckoutOptions): Record<string, string> =>
  options.express ? {} : { [EASYCREDIT_ADDRESS_HASH_FIELD]: cartAddressHash(cart) };

// easyCredit approved the addresses sent at create, so a cart address changed since then refuses the authorization.
// A transaction created before the hash existed has none and is not checked. Only the changed sides are logged.
const assertAddressUnchanged = async (paymentId: string, cart: Cart, storedHash: string | undefined): Promise<void> => {
  if (!storedHash) {
    return;
  }
  const [billingHash, shippingHash] = storedHash.split(':');
  const [currentBilling, currentShipping] = cartAddressHash(cart).split(':');
  const changed = [
    ...(currentBilling !== billingHash ? ['billing'] : []),
    ...(currentShipping !== shippingHash ? ['shipping'] : []),
  ];
  if (changed.length) {
    log.warn('The cart address changed after the easyCredit approval, the authorization was refused', {
      cartId: cart.id,
      paymentId,
      changed,
    });
    await failTransactionQuietly(paymentId, CTTransactionState.Initial);
    throw addressChangedError();
  }
};

// Express only, before the amount check: the return must have set the easyCredit address, the cart must still carry it,
// and a total changed since the return (shipping method, discount code) is synced like on the return.
// The cart is validated even with the totals in sync: a shop that unfroze it may have swapped items at the same total.
const prepareExpressAuthorization = async (
  paymentId: string,
  ecPayment: ECGetPaymentResponse,
  paymentType: ECTransactionPaymentType,
  deadline: number,
): Promise<ECGetPaymentResponse> => {
  // An unanswered PATCH may have been applied with a new decision, and a retry then finds the amounts in sync.
  if (ecPayment.decision?.decisionOutcome !== ECTransactionDecision.POSITIVE) {
    await abandonExpress(paymentId, decisionNotPositiveError());
  }

  const cart = await getCartByPaymentId(paymentId);
  // Not a transaction failure: the express return may still set the address.
  if (isPlaceholderAddress(cart.shippingAddress)) {
    throw expressAddressMissingError();
  }

  let address: BaseAddress;

  try {
    address = getExpressAddress(ecPayment);
  } catch (error: unknown) {
    return abandonExpress(paymentId, error);
  }

  await assertExpressAddressOnCart(paymentId, cart, address);

  // An unfrozen cart fails the amount check anyway; easyCredit must not be changed for it.
  if (cart.cartState !== CTCartState.Frozen) {
    return ecPayment;
  }
  await validateExpressCart(paymentId, cart, paymentType);

  const payment = await getPaymentById(paymentId);
  if (isAmountInSync(cart, ecPayment, payment)) {
    return ecPayment;
  }

  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw authorizationTimeoutError();
  }

  try {
    const synced = await syncExpressAmount(
      payment,
      cart,
      ecPayment,
      paymentType,
      AbortSignal.timeout(Math.min(remaining, EASYCREDIT_REQUEST_TIMEOUT_MS)),
    );

    return synced.ecPayment;
  } catch (error: unknown) {
    // The client answers a cut request with 504; like the other authorize timeouts it can be retried.
    if (error instanceof ECOutcomeUnknownError && error.httpErrorStatus === 504) {
      throw authorizationTimeoutError();
    }
    throw error;
  }
};

// First authorize call of an Initial transaction: freeze and check the cart, send the authorization request, record Pending.
const requestAuthorization = async (
  paymentId: string,
  technicalTransactionId: string,
  ecPayment: ECGetPaymentResponse,
  paymentType: ECTransactionPaymentType,
  deadline: number,
  express: boolean,
  addressHashAtCreate: string | undefined,
): Promise<void> => {
  const owned = await freezeForAuthorization(paymentId, paymentType);
  let remaining: number;

  try {
    const checked = express
      ? await prepareExpressAuthorization(paymentId, ecPayment, paymentType, deadline)
      : ecPayment;
    const cart = await assertAmountMatches(paymentId, checked, CTTransactionState.Initial);
    // This is the cart the request is sent for; the address may have changed since the approval or the first check.
    if (express) {
      await assertExpressAddressOnCart(paymentId, cart, getExpressAddress(checked));
    } else {
      await assertAddressUnchanged(paymentId, cart, addressHashAtCreate);
    }
    await assertCartRulesHold(paymentId, cart, paymentType);
    if (deadline - Date.now() <= 0) {
      throw authorizationTimeoutError();
    }
    await markAuthorizationSent(paymentId, owned);
    remaining = Math.max(deadline - Date.now(), 1);
  } catch (error: unknown) {
    // A failed transaction released the cart already. After the request below the cart stays frozen, as easyCredit may
    // authorize it.
    if (owned) {
      await unfreezeCartOfOpenAttempt(paymentId);
    }
    throw error;
  }

  await initEasyCreditClient().authorizePayment(technicalTransactionId, paymentId, AbortSignal.timeout(remaining));
  // The request is out, but the transaction was Initial until now: a concurrent create or switch may have discarded
  // it. A fast callback may have written Success already, which a waiting caller's poll then sees at once.
  if (!(await setTransactionState(paymentId, CTTransactionState.Pending, CTTransactionState.Initial))) {
    const currentState = getTransaction(await getPaymentById(paymentId))?.state;
    if (currentState !== CTTransactionState.Success) {
      log.error(
        `EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED: the authorization request was sent but the commercetools transaction is no longer Initial, the attempt was discarded concurrently and easyCredit may still authorize it`,
        { paymentId, technicalTransactionId, currentState },
      );
      throw notAuthorizedError();
    }
  }
};

// Without waitForAuthorization it answers once the request is sent, and the easyCredit callback sets Success.
export const handleAuthorizeECPayment = async (paymentId: string, waitForAuthorization = false): Promise<void> => {
  try {
    const deadline = Date.now() + EASYCREDIT_AUTHORIZATION_TIMEOUT_MS;
    const payment = await getPaymentById(paymentId);

    validatePayment(payment);
    validateTransaction(payment);

    const transaction = getTransaction(payment) as Transaction;
    const technicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;

    if (transaction.state === CTTransactionState.Success) {
      return;
    }
    if (transaction.state !== CTTransactionState.Initial && transaction.state !== CTTransactionState.Pending) {
      throw notPreauthorizedError();
    }

    // The client does not map aborts (the poll loop relies on that), so map them here.
    const ecPayment = await initEasyCreditClient()
      .getPayment(technicalTransactionId, AbortSignal.timeout(Math.max(deadline - Date.now(), 1)))
      .catch(async (error: unknown) => {
        const { name } = (error ?? {}) as { name?: string };
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw authorizationTimeoutError();
        }
        // Express only: a Pending transaction may already be authorized, and regular payments keep their behaviour.
        if (
          isExpressPayment(payment) &&
          transaction.state === CTTransactionState.Initial &&
          isEndedAtEasyCredit(error)
        ) {
          await abandonExpress(paymentId, transactionExpiredError());
        }
        throw error;
      });

    if (ecPayment.status === ECTransactionStatus.AUTHORIZED) {
      await syncPaymentTypeBestEffort(payment, ecPayment);
      return await finalizeSuccess(paymentId, technicalTransactionId, ecPayment);
    }
    if (AUTHORIZATION_DECLINED_STATUSES.includes(ecPayment.status)) {
      await failTransaction(paymentId);
      throw notPreauthorizedError();
    }
    if (ecPayment.status !== ECTransactionStatus.PREAUTHORIZED) {
      throw notPreauthorizedError();
    }

    const paymentType = await syncPaymentType(payment, ecPayment);

    if (transaction.state === CTTransactionState.Initial) {
      await requestAuthorization(
        paymentId,
        technicalTransactionId,
        ecPayment,
        paymentType,
        deadline,
        isExpressPayment(payment),
        transaction.custom?.fields?.[EASYCREDIT_ADDRESS_HASH_FIELD] as string | undefined,
      );
    }

    if (waitForAuthorization) {
      await pollUntilAuthorized(paymentId, technicalTransactionId, deadline);
    }
  } catch (error: unknown) {
    log.error('Error in authorizing EasyCredit Payment', error);
    throw error;
  }
};

export const handleAuthorizePayment = async (paymentId: string): Promise<void> => {
  try {
    const payment = await getPaymentById(paymentId);

    validatePayment(payment);
    validateTransaction(payment);

    const transaction = getTransaction(payment) as Transaction;
    if (transaction.state === CTTransactionState.Success) {
      return;
    }
    const ecTechnicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;
    if (transaction.state !== CTTransactionState.Initial && transaction.state !== CTTransactionState.Pending) {
      // Best effort: only to spot a payment easyCredit authorized although commercetools failed it.
      const ecStatus = await initEasyCreditClient()
        .getPayment(ecTechnicalTransactionId, AbortSignal.timeout(EASYCREDIT_CALLBACK_LOOKUP_TIMEOUT_MS))
        .then((ecPayment) => ecPayment.status)
        .catch(() => undefined);
      if (ecStatus === ECTransactionStatus.AUTHORIZED) {
        logDivergence(paymentId, ecTechnicalTransactionId, `callback on a ${transaction.state} transaction`);
      }
      throw notAuthorizedError();
    }

    const ecPayment = await initEasyCreditClient().getPayment(ecTechnicalTransactionId);

    if (ecPayment.status === ECTransactionStatus.AUTHORIZED) {
      await finalizeSuccess(paymentId, ecTechnicalTransactionId, ecPayment);
      // Re-read: finalizeSuccess bumped the version. A failing record must not turn the finished callback into an error.
      await syncPaymentTypeBestEffort(await getPaymentById(paymentId).catch(() => payment), ecPayment);
      return;
    }
    if (AUTHORIZATION_DECLINED_STATUSES.includes(ecPayment.status)) {
      await failTransaction(paymentId);
    }
    throw notAuthorizedError();
  } catch (error: unknown) {
    log.error('Error in authorizing CT Payment', error);
    throw error;
  }
};

const cancelRefusedError = () =>
  new ConnectorError({
    code: ErrorCode.PaymentInProgress,
    message: 'The easyCredit authorization is in progress, so the payment can not be cancelled. Wait for the result.',
    httpErrorStatus: 400,
  });

// The cancel route sends the shopper to the shop's success page on this code.
const transactionIsAuthorizedError = () =>
  new ConnectorError({
    code: ErrorCode.TransactionIsAuthorized,
    message: 'You are not allow to cancel a payment with Easy Credit AUTHORIZED transaction.',
    httpErrorStatus: 400,
  });

export const handleCancelPayment = async (paymentId: string): Promise<string> => {
  try {
    const payment = await getPaymentById(paymentId);

    validatePayment(payment);

    // Repeat hit from browser history, a stale easyCredit page or an attempt a newer one discarded: only finish the release.
    if (getTransaction(payment)?.state === CTTransactionState.Failure) {
      // The redirect back to the shop matters more than this cleanup, so a failure here must not strand the shopper.
      await releaseCartOfEndedAttempt(payment).catch((error: unknown) =>
        log.warn('Could not finish the cart release of the cancelled payment', { paymentId, error }),
      );

      return paymentId;
    }

    if (getTransaction(payment)?.state === CTTransactionState.Success) {
      throw transactionIsAuthorizedError();
    }

    const transaction = validateInitialOrPendingTransaction(payment);
    const ecTechnicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;

    // An expired or superseded easyCredit transaction can't be authorized anymore: cancel it and free the cart anyway.
    // Only an Initial transaction may be treated as expired; a Pending one may already be authorized at easyCredit.
    const easyCreditTransaction = await initEasyCreditClient()
      .getPayment(ecTechnicalTransactionId)
      .catch((error: unknown) => {
        const isExpired = transaction.state === CTTransactionState.Initial && isExpiredECTransactionError(error);
        if (!isGoneAtEasyCredit(error) && !isExpired) {
          throw error;
        }
        log.warn('The easyCredit transaction is gone, skipping the status check', { paymentId });
        return undefined;
      });

    if (easyCreditTransaction?.status === ECTransactionStatus.AUTHORIZED) {
      throw transactionIsAuthorizedError();
    }

    // Pending: the authorization request is already at easyCredit, which can still authorize it. easyCredit has no
    // cancel for that (its cancellation endpoint is for Direct Sales shops only), so only a final easyCredit status
    // (DECLINED, EXPIRED) allows the cancel. Otherwise the callback or authorize decides the result.
    if (
      transaction.state === CTTransactionState.Pending &&
      !(easyCreditTransaction && AUTHORIZATION_DECLINED_STATUSES.includes(easyCreditTransaction.status))
    ) {
      throw cancelRefusedError();
    }

    // Conditional on the state read above: a parallel write (authorize sets Pending or Success) makes it refuse,
    // or 409 and retry once.
    const outcome = await transitionTransaction(
      paymentId,
      CTTransactionState.Failure,
      transaction.state as CTTransactionState,
    );
    if (outcome === 'refused') {
      const state = getTransaction(await getPaymentById(paymentId))?.state;
      if (state === CTTransactionState.Success) {
        throw transactionIsAuthorizedError();
      }
      // A decline callback can write Failure between the refusal and this read: then finish the cancel.
      if (state !== CTTransactionState.Failure) {
        throw cancelRefusedError();
      }
    }

    await releaseCartOfEndedAttempt(payment);

    return paymentId;
  } catch (error) {
    log.error('Error in cancelling payment and unfreezing cart', error);
    throw error;
  }
};

// Nothing was sent to easyCredit yet, so a network error or timeout of the status read is a plain gateway error, not a 500.
const toCaptureLookupError = (error: unknown, code: ErrorCode): unknown => {
  if (error instanceof Errorx) {
    return error;
  }
  // DOMException is not always an Error instance across realms, so match on the name only.
  const name = (error as { name?: string } | null)?.name;
  const timedOut = name === 'AbortError' || name === 'TimeoutError';
  return new ConnectorError({
    code,
    message: 'Transaction lookup failed',
    httpErrorStatus: timedOut ? 504 : 502,
    cause: error,
  });
};

const MAX_STATE_UPDATE_ATTEMPTS = 3;

// The action targets one transaction, so after a parallel update it is repeated on the latest version,
// unless the transaction has left its state meanwhile, for example completed by a notification.
const changeTransactionState = async (
  payment: Payment,
  transaction: Transaction,
  state: CTTransactionState,
): Promise<Payment> => {
  let current = payment;
  for (let attempt = 1; ; attempt++) {
    try {
      return await updatePayment(current, [{ action: 'changeTransactionState', transactionId: transaction.id, state }]);
    } catch (error) {
      if ((error as Errorx).httpErrorStatus !== 409 || attempt >= MAX_STATE_UPDATE_ATTEMPTS) {
        throw error;
      }
      current = await getPaymentById(payment.id);
      if (current.transactions.find(({ id }) => id === transaction.id)?.state !== transaction.state) {
        return current;
      }
    }
  }
};

// The easyCredit error is what the caller needs, so a failed state update must not replace it.
const markTransactionAsFailed = async (payment: Payment, transaction: Transaction): Promise<void> => {
  await changeTransactionState(payment, transaction, CTTransactionState.Failure).catch((updateError) =>
    log.error('Failed to mark transaction as failed', {
      paymentId: payment.id,
      transactionId: transaction.id,
      type: transaction.type,
      error: updateError,
    }),
  );
};

// Returns undefined if a parallel capture request added its Charge first.
const addPendingCharge = async (payment: Payment, authorization: Transaction): Promise<Payment | undefined> => {
  try {
    return await updatePayment(payment, [
      { action: 'addTransaction', transaction: mapPendingChargeTransaction(authorization) },
    ]);
  } catch (error) {
    if ((error as Errorx).httpErrorStatus === 409 && getActiveCaptureTransaction(await getPaymentById(payment.id))) {
      log.info('Payment was captured by a parallel request', { paymentId: payment.id });
      return undefined;
    }
    throw error;
  }
};

// easyCredit takes one capture per transaction and answers 409 to any further one, so sending again is safe.
const sendCapture = async (
  payment: Payment,
  charge: Transaction,
  ecTransactionId: string,
  trackingNumber: string | undefined,
  resend: boolean,
): Promise<void> => {
  const logContext = { paymentId: payment.id, transactionId: charge.id };
  try {
    await initEasyCreditClient().capturePayment(ecTransactionId, payment.id, trackingNumber);
  } catch (error) {
    if (error instanceof ECOutcomeUnknownError) {
      log.warn('easyCredit capture outcome unknown, the Charge stays Pending', { ...logContext, error });
      throw error;
    }
    // Its booking then completes the Charge, or fails it and further captures answer 400.
    if ((error as Errorx).httpErrorStatus === 409) {
      log.info('easyCredit already has a capture for the transaction, the Charge stays Pending', logContext);
      return;
    }
    // An earlier send may have reached easyCredit, so only its booking may fail the Charge.
    if (resend) {
      log.warn('easyCredit rejected the capture sent again, the Charge stays Pending', { ...logContext, error });
      throw error;
    }
    await markTransactionAsFailed(payment, charge);
    throw error;
  }
};

// Completes a Pending Charge from the easyCredit bookings, as its notification may never come.
const settlePendingCharge = async (
  payment: Payment,
  charge: Transaction,
  ecTransaction: ECGetMerchantTransactionResponse,
  trackingNumber?: string,
): Promise<void> => {
  const logContext = { paymentId: payment.id, transactionId: charge.id, ecStatus: ecTransaction.status };
  if (!ecTransaction.bookings) {
    log.warn('easyCredit sent the transaction without bookings, the Pending Charge stays open', logContext);
    return;
  }
  const captureBookings = getCaptureBooking(ecTransaction.bookings);
  const result = getCaptureResult(captureBookings);

  if (result?.status === EASYCREDIT_BOOKING_STATUS_DONE) {
    await changeTransactionState(payment, charge, CTTransactionState.Success);
    log.info('Pending Charge completed from the easyCredit capture booking', logContext);
    return;
  }

  if (result) {
    log.warn('Pending Charge set to Failure from the easyCredit capture booking', {
      ...logContext,
      reason: result.message?.messageEN,
    });
    await changeTransactionState(payment, charge, CTTransactionState.Failure);
    throw captureBookingFailedError(result);
  }

  if (captureBookings.length > 0) {
    log.info('Payment capture is still being processed, capture request ignored', logContext);
    return;
  }

  // easyCredit either never received the capture of this Charge or has not listed its booking yet.
  log.info('No easyCredit capture booking for the Pending Charge, capture sent again', logContext);
  await sendCapture(payment, charge, charge.interactionId ?? ecTransaction.transactionId, trackingNumber, true);
};

// The notification is the usual way to complete refunds; this covers the ones it never completed.
// Without the bookings or after a failed write the refunds stay open, which does not block the request.
const settleRefunds = async (
  payment: Payment,
  ecTransaction: ECGetMerchantTransactionResponse | undefined,
): Promise<Payment> => {
  if (!ecTransaction || getOpenRefundTransactions(payment).length === 0) {
    return payment;
  }
  if (!ecTransaction.bookings) {
    log.warn('easyCredit sent the transaction without bookings, open refunds stay open', { paymentId: payment.id });
    return payment;
  }
  try {
    return await settleOpenRefunds(payment, ecTransaction.bookings);
  } catch (error) {
    log.warn('Open refunds could not be settled from the easyCredit bookings', { paymentId: payment.id, error });
    return await getPaymentById(payment.id);
  }
};

// Only open refunds need the bookings before a refund, so the read is skipped without them and a failed one is not fatal.
const readTransactionForOpenRefunds = async (
  payment: Payment,
  ecTransactionId: string,
): Promise<ECGetMerchantTransactionResponse | undefined> => {
  if (getOpenRefundTransactions(payment).length === 0) {
    return undefined;
  }
  return await initEasyCreditClient()
    .getMerchantTransaction(ecTransactionId)
    .catch((error: unknown) => {
      log.warn('easyCredit bookings could not be read, open refunds stay open', { paymentId: payment.id, error });
      return undefined;
    });
};

const hasCharge = (payment: Payment): boolean =>
  payment.transactions.some(({ type }) => type === CTTransactionType.Charge);

// The bookings decide a Pending Charge and show a failed capture, so only then must the read succeed.
// A first capture needs them for open refunds only, like a refund request.
const readTransactionForCapture = async (
  payment: Payment,
  ecTransactionId: string,
): Promise<ECGetMerchantTransactionResponse | undefined> => {
  if (!hasCharge(payment)) {
    return await readTransactionForOpenRefunds(payment, ecTransactionId);
  }
  return await initEasyCreditClient()
    .getMerchantTransaction(ecTransactionId)
    .catch((error: unknown) => {
      throw toCaptureLookupError(error, ErrorCode.MerchantTransactionLookupFailed);
    });
};

// A capture after a failed one is refused, so it is not sent. Without the bookings, its 409 keeps the new Charge Pending.
const assertNoFailedCapture = (ecTransaction?: ECGetMerchantTransactionResponse): void => {
  const result = ecTransaction?.bookings && getCaptureResult(getCaptureBooking(ecTransaction.bookings));
  if (result?.status === EASYCREDIT_BOOKING_STATUS_FAILED) {
    throw captureBookingFailedError(result);
  }
};

export const handleCapturePayment = async (paymentId: string, trackingNumber?: string): Promise<void> => {
  const fetchedPayment = await getPaymentById(paymentId);

  validatePayment(fetchedPayment);
  validateSuccessTransaction(fetchedPayment);

  // A repeated request, for example a shipping event sent twice, succeeds without capturing again.
  if (getSuccessCaptureTransactions(fetchedPayment).length > 0) {
    log.info('Payment already captured, capture request ignored', { paymentId });
    return;
  }

  const transaction = getSuccessTransaction(fetchedPayment) as Transaction;
  // Read once for the open refunds, the Pending Charge and a failed capture.
  const ecTransaction = await readTransactionForCapture(fetchedPayment, transaction.interactionId as string);

  const payment = await settleRefunds(fetchedPayment, ecTransaction);

  const pendingCharge = getPendingCaptureTransactions(payment)[0];
  if (pendingCharge) {
    // The read succeeded, as the payment has a Charge.
    await settlePendingCharge(
      payment,
      pendingCharge,
      ecTransaction as ECGetMerchantTransactionResponse,
      trackingNumber,
    );
    return;
  }

  assertNoFailedCapture(ecTransaction);
  const ecTechnicalTransactionId = transaction.custom?.fields.easyCreditTechnicalTransactionId as string;

  const easyCreditTransaction = await initEasyCreditClient()
    .getPayment(ecTechnicalTransactionId, AbortSignal.timeout(EASYCREDIT_REQUEST_TIMEOUT_MS))
    .catch((error: unknown) => {
      throw toCaptureLookupError(error, ErrorCode.TransactionLookupFailed);
    });

  if (easyCreditTransaction.status !== ECTransactionStatus.AUTHORIZED) {
    throw new ConnectorError({
      code: ErrorCode.TransactionIsNotAuthorized,
      message: 'You are not allow to capture a payment without Easy Credit AUTHORIZED transaction.',
      httpErrorStatus: 400,
    });
  }

  // Added before easyCredit is called, so an early notification finds the Charge and a parallel capture hits the version lock.
  const chargedPayment = await addPendingCharge(payment, transaction);
  if (!chargedPayment) {
    return;
  }
  const charge = getAddedTransaction(
    payment,
    chargedPayment,
    CTTransactionType.Charge,
    CTTransactionState.Pending,
  ) as Transaction;

  await sendCapture(chargedPayment, charge, easyCreditTransaction.decision.transactionId, trackingNumber, false);

  log.info('Capture payment initiated successfully', { paymentId });
};

// The response is 202 with the payment either way; the refund transaction state carries the outcome.
export const handleRefundPayment = async (paymentId: string, refundAmount: number): Promise<Payment> => {
  const refundCents = validateRefundAmountFormat(refundAmount);
  const fetchedPayment = await getPaymentById(paymentId);

  validatePayment(fetchedPayment);
  validateSuccessTransaction(fetchedPayment);

  const ecTransactionId = getSuccessTransaction(fetchedPayment)?.interactionId as string;

  // Settled first, so a refund that failed meanwhile no longer counts against the remaining amount.
  const payment = await settleRefunds(
    fetchedPayment,
    await readTransactionForOpenRefunds(fetchedPayment, ecTransactionId),
  );
  validateRefundAmountLeft(payment, refundCents);

  const updatedCTPayment = await updatePayment(payment, [
    {
      action: 'addTransaction',
      transaction: {
        type: CTTransactionType.Refund,
        state: CTTransactionState.Initial,
        amount: mapAmountToCTTransactionAmount(refundCents / 100),
        timestamp: new Date().toISOString(),
      },
    },
  ]);

  const initialRefundTransaction = validateInitialRefundTransaction(payment, updatedCTPayment);

  const refundPayload: ECRefundPayload = {
    value: refundCents / 100,
    bookingId: initialRefundTransaction.id,
  };

  let state = CTTransactionState.Pending;
  try {
    await initEasyCreditClient().refundPayment(ecTransactionId, refundPayload);
  } catch (error) {
    // easyCredit may still book a refund with an unknown outcome, so it stays open for the notification.
    if (!(error instanceof ECOutcomeUnknownError)) {
      state = CTTransactionState.Failure;
    }
    log.error('easyCredit did not accept the refund', {
      paymentId,
      transactionId: initialRefundTransaction.id,
      state,
      error,
    });
  }

  try {
    return await changeTransactionState(updatedCTPayment, initialRefundTransaction, state);
  } catch (updateError) {
    // Nothing was booked for a failed refund, so the caller may retry; an open one must not invite a second refund.
    if (state === CTTransactionState.Failure) {
      throw updateError;
    }
    log.error('The refund is open at easyCredit, but its Pending state was not saved', {
      paymentId,
      transactionId: initialRefundTransaction.id,
      error: updateError,
    });
    return updatedCTPayment;
  }
};
