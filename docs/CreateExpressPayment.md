# Create Express Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [Placeholder address](#placeholder-address)
* [Shipping costs](#shipping-costs)
* [Customer relationship](#customer-relationship)
* [Stored express flag](#stored-express-flag)
* [Second express click](#second-express-click)
* [Check the payment types](#check-the-payment-types) (`GET /payments/express/payment-method`)
* [Test notes](#test-notes)

## Overview

This call starts an easyCredit express checkout from the product page or the cart. The connector creates the easyCredit transaction without shopper data and without addresses. The shopper enters both on the easyCredit payment page. The call returns the `redirectUrl` of the easyCredit payment page. The optional `paymentType` selects `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`.

All other behavior is the same as in [Create Payment](./CreatePayment.md): payment type availability, excluded cart items, cart freeze, cleanup on failure and the CT `Authorization` transaction. For the differences, see [Differences to Create Payment](#differences-to-create-payment).

| | |
| --- | --- |
| Method and path | `POST /payments/express` |
| Authentication | Session (`X-Session-Id`). The connector uses the cart of the session. |
| Caller | The [express button component](./WebComponents.md#express-button-component), when the shopper clicks the button |
| Success | `201 Created` |

<br />

## Request

```http
POST https://<processor-url>/payments/express
X-Session-Id: <session_id>
Content-Type: application/json
```

| Field | Rule |
| --- | --- |
| `paymentType` | Optional. The default is `INSTALLMENT_PAYMENT`. Use `BILL_PAYMENT` for pay by invoice. |
| `redirectLinks.urlSuccess`, `redirectLinks.urlCancellation`, `redirectLinks.urlDenial` | Required. Absolute `http` or `https` URLs, see [Redirect links](./CreatePayment.md#redirect-links). The connector always checks these links. |

```json
{
    "paymentType": "INSTALLMENT_PAYMENT",
    "redirectLinks": {
        "urlSuccess": "https://example.com/checkout?step=review&express=1",
        "urlCancellation": "https://example.com/cart",
        "urlDenial": "https://example.com/cart"
    }
}
```

The connector ignores a `cartId` and a `customerRelationship` in the body. The connector uses the cart of the session and derives the customer relationship, see [Customer relationship](#customer-relationship).

The cart of the session must have the shipping mode `Single`. For an express checkout from the product page, the shop puts the product into this cart before the call. The cart does not need addresses or an email.

We recommend that `urlSuccess` points to the confirm page of the shop. This page calls [Express Return](./ExpressReturn.md). The connector cannot check this. If a page authorizes the payment without the express return, the page gets `400 ExpressAddressMissing`. Thus the placeholder never gets into an order. The redirects to `urlCancellation` and `urlDenial` use the [cancel webhook](./CancelPayment.md#request-from-the-browser), which releases the cart.

<br />

## Response

**Status:** `201 Created`. The body is the same as in [Create Payment](./CreatePayment.md#success-response).

| Field | Meaning |
| --- | --- |
| `technicalTransactionId` | The technical ID of the easyCredit transaction. |
| `paymentId` | The ID of the new CT payment. Send it to [Express Return](./ExpressReturn.md). |
| `redirectUrl` | The easyCredit payment page. Send the shopper to this URL. |
| `transactionInformation` | The status and the decision of the new easyCredit transaction. |

```json
{
    "technicalTransactionId": "c2b818bb.1120065723LwY1rRZcggpX9az7qUgAvdEh",
    "paymentId": "25559370-d4a0-4291-b84e-b0f7e46d6972",
    "redirectUrl": "https://ratenkauf.easycredit.de/app/payment/c2b818bb.1120065723LwY1rRZcggpX9az7qUgAvdEh/finanzierungsvorgaben",
    "transactionInformation": {
        "status": "OPEN",
        "decision": {
            "decisionOutcome": "",
            "decisionOutcomeText": null
        }
    }
}
```

<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

This call never returns the address codes `InvalidBillingAddress`, `InvalidShippingAddress`, `AddressesUnmatched` and `InvalidAddress`.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `401` | `invalid_token` | See [Authentication errors](./ErrorResponses.md#authentication-errors). | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |
| `400` | `InvalidSession` | The session has no cart. | No change. | Do not retry. Create a session for the cart. |
| `400` | `RequiredField` | `redirectLinks` or one of its links is missing. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidField` | A link is not an absolute `http` or `https` URL, or its host is not in `REDIRECT_ALLOWED_HOSTS`. Or the link has a user name or password, whitespace, a control character or a backslash. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidJsonInput` | The body does not match the schema in another way, for example an unknown `paymentType` or a link that is not a string. | No change. | Do not retry. Fix the request. |
| `404` | `CartNotFound` | The cart of the session does not exist. | No change. | Do not retry. Create a session for an existing cart. |
| `400` | `ExpressShippingModeNotSupported` | The cart has the shipping mode `Multiple`. | No change. | Do not offer express for this cart. |
| `400` | `ShippingMethodMissing` | The shop froze the cart with `HardFreeze`, and the cart has no shipping method. The connector cannot set one. See [Shipping costs](#shipping-costs). | No change. | Set a shipping method before the shop freezes the cart. |
| `400` | `InvalidCurrency`, `CorporateCustomerNotAllowed`, `InvalidAmount`, `PaymentTypeNotAvailable`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems` | See [Get Payment Method](./GetPaymentMethod.md#error-responses). | No change. | See [Get Payment Method](./GetPaymentMethod.md#error-responses). |
| `400` | `PaymentInProgress` | An earlier easyCredit payment of the cart is still in progress. See [Create Payment](./CreatePayment.md#error-response-400) and [Abandoned attempt](#abandoned-attempt). | No change. | See [Create Payment](./CreatePayment.md#error-response-400). |
| `400` | `TransactionNotSuccess` | easyCredit answered the new transaction with a negative decision. The message is the `decisionOutcomeText`. | The CT transaction is `Failure`. The connector restores the cart. | See [Create Payment](./CreatePayment.md#error-response-400). |
| easyCredit status | `TransactionCreationFailed` | easyCredit rejected the create request. | The connector restores the cart and removes the new payment from the cart. | Check the processor logs. |
| commercetools status, for example `409` | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | commercetools refused a read or a write of the connector, for example `addPayment` while another request changed the cart. | The connector restores the cart, see [Side effects](#side-effects). | Call again for a `409` or a `5xx`. Otherwise do not retry. |
| `503` | `ExpressNotConfigured` | The payment custom type is missing or does not have the three express fields. | No change. | Redeploy the connector, see [Stored express flag](#stored-express-flag). |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed`, `EasyCreditUnavailable` | See [Get Payment Method](./GetPaymentMethod.md#error-responses). | No change. | See [Get Payment Method](./GetPaymentMethod.md#error-responses). |

<br />

## Side effects

On success, the call changes these values:

- **Payment:** the connector creates a CT payment with an `Initial` `Authorization` transaction and the express custom type, see [Stored express flag](#stored-express-flag).
- **Cart:** the connector adds the payment to the cart. A cart without a shipping address gets the [placeholder address](#placeholder-address). A cart without a shipping method gets the default method, see [Shipping costs](#shipping-costs).
- **Earlier attempts:** the connector discards an earlier attempt of the cart, as described in [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout).

The cart stays `Active`. The authorization freezes the cart. If a step fails after the first cart change, the connector restores the cart. A payment without a transaction does not stay on the cart.

<br />

## How it works

### Before the call

The post-deploy script must have created the payment custom type, see [Stored express flag](#stored-express-flag).

### Differences to Create Payment

| | Create Payment | Create Express Payment |
| --- | --- | --- |
| Cart | `cartId` from the request body | Cart of the session. The connector ignores a `cartId` in the body. |
| Shipping mode | `Single` or `Multiple` | `Single` only. `Multiple` returns `400 ExpressShippingModeNotSupported`. |
| Address check | Identical, complete billing and shipping address in `DE` | Not checked here, because the shopper enters the address on the easyCredit payment page. The authorization checks the address, see [Authorize Payment](./AuthorizePayment.md#express-payments). |
| Private person check (`BILL_PAYMENT`) | Business Unit and company in the addresses | Business Unit, and a company in the billing address if the cart has one |
| easyCredit transaction | Sends `customer`, `invoiceAddress` and `shippingAddress` from the cart | Sends none of them |
| `customerRelationship` | Required in the body and sent to easyCredit | The connector derives the value from commercetools and ignores a value in the body, see [Customer relationship](#customer-relationship). |
| Redirect links | Any string, unless `REDIRECT_ALLOWED_HOSTS` is set, see [Redirect links](./CreatePayment.md#redirect-links) | Always checked, see [Redirect links](./CreatePayment.md#redirect-links) |
| CT payment | No custom type | Payment custom type with `easyCreditExpress: true`, see [Stored express flag](#stored-express-flag) |
| Cart freeze | See [Cart freeze](./CreatePayment.md#cart-freeze) | Same: the cart stays `Active` until the authorization. A cart without a shipping address first gets a placeholder, see [Placeholder address](#placeholder-address). A cart without a shipping method gets the default method, see [Shipping costs](#shipping-costs). |

The connector checks the currency, the payment type availability, the limits and the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items) against the cart exactly as in Create Payment. The `paymentType` that the express button sends is only a selection.

The amount check uses the cart total after the connector sets the default shipping method, see [Shipping costs](#shipping-costs).

<br />

## Placeholder address

commercetools sets a shipping method only on a cart with a shipping address. commercetools also freezes only such a cart (see [Test notes](#test-notes)). Thus a cart without a shipping address gets the placeholder `{ "country": "DE" }`. The connector adds the placeholder in the same update that sets the shipping method, see [Shipping costs](#shipping-costs). [Express Return](./ExpressReturn.md) replaces the placeholder with the address from easyCredit.

The cart stays `Active`. Thus the placeholder is on an editable cart while the shopper is on the easyCredit page, and after a browser Back. Do not show the placeholder as the address of the shopper, because the placeholder holds only the country. If the shopper or the shop replaces the placeholder, the connector no longer treats this address as its placeholder and does not remove it. Express Return sets the shipping method for the easyCredit address. The authorization freezes the cart and syncs a total that changed after the return, see [Authorize Payment](./AuthorizePayment.md#express-payments).

The CT payment records two values. `easyCreditExpressPlaceholderAddress` records whether the connector added the placeholder. `easyCreditExpressShippingMethod` records which shipping method the connector set.

If the attempt ends without an order, the connector releases the cart: it removes the placeholder and the shipping method that it set, and unfreezes a frozen cart. For the details, see [Cart cleanup](./CancelPayment.md#cart-cleanup). The connector releases the cart in these cases:

- The shopper cancels, or easyCredit declines.
- The authorization gets `DECLINED`, `EXPIRED` or a failed check.
- The create request itself fails.

<br />

## Shipping costs

easyCredit finances the order value including shipping costs. easyCredit accepts no later increase of the amount, see [Shipping costs and amount sync](./ExpressReturn.md#shipping-costs-and-amount-sync). Thus the amount that this call sends must already include the shipping costs. TeamBank's plugins also include the shipping costs.

If a cart has no shipping method, the connector sets the default method that matches the cart. This occurs in the same update as the placeholder. The method matches the placeholder `{ "country": "DE" }`, or the shipping address that the cart already has. If the shopper already selected a method, the connector keeps this method. If no method matches, the cart gets no method. If no method matches the easyCredit address either, [Express Return](./ExpressReturn.md) ends the attempt.

A cart that the shop froze before the express click keeps its freeze. With `SoftFreeze`, the cart gets the method in its own update. `HardFreeze` rejects `setShippingMethod`. Thus the connector refuses such a cart without a method with `400 ShippingMethodMissing`, before anything changes. Otherwise the return would always add shipping costs that easyCredit cannot accept.

If this method still matches the easyCredit address, Express Return keeps the method. If the total still rises after the return (another method, an address in another shipping zone), the attempt ends with `400 AmountIncreaseNotPossible`.

If the attempt ends without an order, the connector removes the method that it set, see [Cart cleanup](./CancelPayment.md#cart-cleanup).

### Abandoned attempt

If the shopper leaves the easyCredit page and does not cancel, no callback arrives. The placeholder stays on the cart, and the cart stays editable. If the attempt is over, the next request for the cart ends the attempt:

- A second express click discards the attempt. The placeholder passes to the new attempt, see [Second express click](#second-express-click).
- The regular [Get Payment Method](./GetPaymentMethod.md) and [Create Payment](./CreatePayment.md) end the attempt before they check the cart. They set the transaction to `Failure`. Then one cart update removes the payment from the cart and releases the cart, see [Cart cleanup](./CancelPayment.md#cart-cleanup). The two endpoints do this only for the cart of the session (`X-Session-Id`). For another `cartId`, the endpoints check the cart as it is.

The state of the attempt decides if the attempt is over. For an `Initial` transaction, the connector reads the state from easyCredit:

| State | Get Payment Method | Create Payment |
| --- | --- | --- |
| `Failure` transaction, `DECLINED`, `EXPIRED`, unknown to easyCredit (`404`, `410`), or expired (`400 CONSTRAINT_VIOLATION` on `decision`) | Ends it | Ends it |
| `OPEN`: the shopper can still be on the easyCredit page | Keeps it | Ends it, as a new checkout does for [stale attempts](./CreatePayment.md#switching-in-the-shop-checkout) |
| `PREAUTHORIZED` (waits for the authorize call of the shop), `AUTHORIZED`, a `Pending` or `Success` transaction, or a failed lookup | Keeps it | `400 PaymentInProgress`, nothing changes |

A kept attempt does not change the cart. Thus Get Payment Method reports the placeholder like any incomplete address. For the time when easyCredit expires a transaction, see [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout).

easyCredit reports `PREAUTHORIZED` as soon as its decision page shows (see [Test notes](#test-notes)). This is before the shopper continues to the shop. If the shopper closes the tab on this page, the attempt stays `PREAUTHORIZED`. This attempt does not block the shopper:

- When the shop sets a real address on the cart, the placeholder is gone. Create Payment then discards the attempt like any [stale attempt](./CreatePayment.md#switching-in-the-shop-checkout). The `PaymentInProgress` refusal above applies only while the placeholder is on the cart.
- A second express click also discards the attempt, see [Second express click](#second-express-click).

<br />

## Customer relationship

easyCredit uses `customerRelationship` for its risk assessment. For express, the connector builds this value from commercetools, as TeamBank's own plugins for Shopware 6, WooCommerce and Magento 2 do. The connector ignores a value in the request body. The regular [Create Payment](./CreatePayment.md) still takes the value from the body.

| Field | Guest (no `customerId`) | Logged-in customer |
| --- | --- | --- |
| `orderDoneWithLogin` | `false` | `true` |
| `numberOfOrders` | `0` | Orders of the customer in commercetools |
| `customerSince` | not sent | Date the account was created |
| `logisticsServiceProvider` | Name of the shipping method of the cart, at most 255 characters: the default method set before the transaction is created, see [Shipping costs](#shipping-costs). Not sent if no method matches. | Same |

easyCredit rejects a logged-in order without `customerSince`, so the connector always sends this field:

- The account date needs the optional `view_customers` scope. Without this scope, the connector uses the date of the first order of the customer. If there is no order, the connector uses today. These dates are never earlier than the account date, so these dates cannot make a customer look older than the customer is.
- If the connector cannot read the orders, `numberOfOrders` is `0` and the connector logs a warning.

The connector does not count the orders of a guest by email, because anyone can enter the email of another shopper. The connector does not send `customerStatus`, `negativePaymentInformation` and `riskyItemsInShoppingCart`. TeamBank's plugins also do not send these fields.

<br />

## Stored express flag

The CT payment gets the custom type configured in `PAYMENT_CUSTOM_TYPE_KEY` (default `easy-credit-payment`) with these fields:

| Field | Content |
| --- | --- |
| `easyCreditExpress` | Boolean, always `true`. |
| `easyCreditExpressPlaceholderAddress` | Boolean, `true` if the connector added the placeholder address, see [Placeholder address](#placeholder-address). |
| `easyCreditExpressShippingMethod` | String, ID of the shipping method that the connector set at the create call or at the return, see [Shipping costs](#shipping-costs). Not set if the cart kept its own method. |

The type also has the field `easyCreditCaptureError` for all easyCredit payments, see [Capture error field](./CapturePayment.md#capture-error-field). Express does not need this field.

If no type with this key exists, the post-deploy script creates the type. If a type with this key exists, the script adds the missing fields to this type. Other connectors can then share the type. The existing type must include `payment` in its `resourceTypeIds`. Otherwise the post-deploy script fails. The deployment status can still show success, so read the type after the deploy.

**Existing deployments** get the type or the new field only when the post-deploy script runs again. Redeploy the connector before the shop enables express. Until then, this call and the [payment type check](#check-the-payment-types) return `503 ExpressNotConfigured`, before they read or change the cart. The connector also logs that the type is missing. This does not affect the regular Create Payment.

Payments created with [Create Payment](./CreatePayment.md) have no custom type at creation. After a failed capture, they can get the payment custom type, see [Capture error field](./CapturePayment.md#capture-error-field).

<br />

## Second express click

The shopper can click the express button again for the same cart while the first easyCredit page is still open. This second click discards the first attempt, as described in [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout). If the first attempt added a placeholder, the placeholder stays and passes to the new attempt. If the new attempt ends without an order, the connector removes the placeholder.

If the shopper then cancels in the tab of the first attempt, the cancel webhook finds a `Failure` transaction. The webhook does not change the transaction and redirects to `urlCancellation`. The discarded payment is no longer on the cart, so the cart of the new attempt stays as it is, see [Cancel Payment](./CancelPayment.md#already-failed-attempt).

<br />

## Check the payment types

This is a second endpoint: `GET /payments/express/payment-method`. The endpoint checks if the shop can show an express button for a payment type. [Get Payment Method](./GetPaymentMethod.md) checks the addresses, so it always fails for an express cart. This endpoint checks the cart of the session with the same rules as Create Express Payment. It returns the same response as Get Payment Method. Call it once for each payment type.

| | |
| --- | --- |
| Method and path | `GET /payments/express/payment-method` |
| Authentication | Session (`X-Session-Id`). The connector uses the cart of the session. |
| Caller | The [express button component](./WebComponents.md#express-button-component) in the cart (`CART`) |
| Success | `200 OK` |

The express button component calls this endpoint for the cart placement. On the product page, the component uses the payment types of `GET /operations/widget-enabled?productTypeId=<uuid>` instead. These payment types already exclude the types that exclude the product type.

Unlike Get Payment Method, this endpoint does not end an [abandoned attempt](#abandoned-attempt). It does not change the cart or the payment.

### Payment type check request

```http
GET https://<processor-url>/payments/express/payment-method?paymentType=BILL_PAYMENT
X-Session-Id: <session_id>
```

| Parameter | Rule |
| --- | --- |
| `paymentType` (query) | Optional. `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`. |
| `X-Session-Id` (header) | Required. The session of the cart. |

### Payment type check response

**Status:** `200 OK`. The connector can offer the requested payment type for express.

| Field | Meaning |
| --- | --- |
| `webShopId` | The easyCredit webshop ID from the connector configuration. |
| `amount` | The cart total in EUR. |
| `paymentTypes.<type>.available` | If the connector can offer the payment type for this cart. |
| `paymentTypes.<type>.minAmount`, `paymentTypes.<type>.maxAmount` | The effective limits in EUR, as in [Get Payment Method](./GetPaymentMethod.md#response). |

```json
{
  "webShopId": "<webShopId>",
  "amount": 500,
  "paymentTypes": {
    "INSTALLMENT_PAYMENT": {
      "available": true,
      "minAmount": 200,
      "maxAmount": 10000
    },
    "BILL_PAYMENT": {
      "available": true,
      "minAmount": 50,
      "maxAmount": 5000
    }
  }
}
```

### Payment type check errors

No error changes the cart or the payment. For each error, hide the express button for the requested payment type.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `401` | `invalid_token` | See [Authentication errors](./ErrorResponses.md#authentication-errors). | No change. | Hide the express button. |
| `400` | `InvalidSession` | The session has no cart. | No change. | Hide the express button. |
| `400` | `InvalidField` | `paymentType` is not `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. | No change. | Hide the express button. Fix the request. |
| `404` | `CartNotFound` | The cart of the session does not exist. | No change. | Hide the express button. |
| `400` | `ExpressShippingModeNotSupported` | The cart has the shipping mode `Multiple`. | No change. | Hide the express button. |
| `400` | `InvalidCurrency`, `CorporateCustomerNotAllowed`, `InvalidAmount`, `PaymentTypeNotAvailable`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems` | See [Get Payment Method](./GetPaymentMethod.md#error-responses). | No change. | Hide the express button. |
| `503` | `ExpressNotConfigured` | The payment custom type is missing or does not have the three express fields. | No change. | Hide the express button. Redeploy the connector, see [Stored express flag](#stored-express-flag). |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed`, `EasyCreditUnavailable` | See [Get Payment Method](./GetPaymentMethod.md#error-responses). | No change. | Hide the express button. |

<br />

## Test notes

- 2026-11-12, easyCredit sandbox: easyCredit reported `PREAUTHORIZED` as soon as its decision page showed, before the shopper continued to the shop. The states in [Abandoned attempt](#abandoned-attempt) come from this test.
- 2026-11-30, commercetools: commercetools did not set a shipping method on a cart without a shipping address and did not freeze such a cart. The answer was `400 InvalidOperation`, "Shipping address is not set."
