# Get Payment Method

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
  * [Workflow](#workflow)
  * [Payment type availability](#payment-type-availability)
  * [Excluded cart items](#excluded-cart-items)
  * [Merchant amount limits](#merchant-amount-limits)
  * [Webshop configuration](#webshop-configuration)
  * [PaymentTypeNotAvailable for pay by invoice](#paymenttypenotavailable-for-pay-by-invoice)

## Overview

This call checks if the connector can offer an easyCredit payment type for a cart. If the connector can offer the requested payment type, the response has the webshop ID, the cart amount and the availability of each payment type. The checkout component needs this data to show the payment method. If the connector cannot offer the requested payment type, the call returns an error with the reason. The checkout component calls this endpoint once for each payment method that it shows.

| Property | Value |
| --- | --- |
| Method and path | `GET /payments/payment-method/{cartId}` |
| Authentication | Session (`X-Session-Id`) |
| Caller | Checkout component in the browser, with `paymentType=INSTALLMENT_PAYMENT` or `paymentType=BILL_PAYMENT` |
| Success | `200 OK` |

## Request

```http
GET https://<processor-url>/payments/payment-method/{cartId}?paymentType=BILL_PAYMENT
X-Session-Id: <session_id>
```

To get the `X-Session-Id`, see the [commercetools Sessions API documentation](https://docs.commercetools.com/checkout/installing-checkout#create-checkout-sessions).

| Parameter | Rule |
| --- | --- |
| `cartId` (path) | Required. The ID of a cart in commercetools. |
| `paymentType` (query) | Optional. `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`. |

<a id="success-response-200"></a>
## Response

Status: `200 OK`. The call returns `200` only if the connector can offer the requested payment type.

| Field | Meaning |
| --- | --- |
| `webShopId` | The easyCredit webshop ID from the connector configuration. |
| `amount` | The cart total in EUR. |
| `paymentTypes.<type>.available` | `true` if the connector can offer the payment type for this cart. `INSTALLMENT_PAYMENT.available` is `true` only if `INSTALLMENT_PAYMENT_ENABLED=1`. `BILL_PAYMENT.available` is `true` only if `BILL_PAYMENT_ENABLED=1`. |
| `paymentTypes.<type>.minAmount`, `maxAmount` | The effective limits in EUR: the limits of the fresh webshop configuration, narrowed by the [merchant amount limits](#merchant-amount-limits). The call omits them for `BILL_PAYMENT` if a pay by invoice configuration field is missing or not valid, `null` included. |

The `200` response reports both payment types. The connector checks the cart, for example the addresses and the private person, only for the requested `paymentType`. For the other payment type, `available` therefore depends only on its feature flag, the webshop configuration, the limits and its excluded cart items.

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

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

An error response has no `paymentTypes`. For the cart and availability codes, `fields` has only the `webShopId`, so that the checkout component can show the error. Other errors have other `fields` or no `fields`. If you use the checkout component, it hides the payment method or shows the message, see [Availability](./WebComponents.md#availability). The shop action below is for a shop that calls this endpoint itself.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidBillingAddress` | The cart has no billing address. The call then also returns `AddressesUnmatched`. | No change. | Show the message. Let the shopper enter the address. |
| `400` | `InvalidShippingAddress` | The cart has no shipping address. The call then also returns `AddressesUnmatched`. | No change. | Show the message. Let the shopper enter the address. |
| `400` | `AddressesUnmatched` | The billing and shipping addresses differ in one of the fields in [Payment type availability](#payment-type-availability), or the country is not `DE`. For `BILL_PAYMENT`, this applies to each shipping address of the cart. | No change. | Show the message. Let the shopper correct the addresses. |
| `400` | `InvalidAddress` | The billing address is not complete or not valid: `firstName`, `lastName`, `streetName` or `city` is blank, or `postalCode` does not have 5 digits. If both addresses exist, the call returns this code in addition to the codes above. | No change. | Show the message. Let the shopper correct the billing address. |
| `400` | `InvalidCurrency` | The cart currency is not `EUR`. | No change. | Show the message. |
| `400` | `CorporateCustomerNotAllowed` | The cart has a Business Unit, or a company in the billing address or in a shipping address. Both payment types are for private persons only. | No change. | Show the message. |
| `400` | `InvalidField` | `paymentType` is not `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. `fields` has the value that is not valid and the allowed values. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidAmount` | The cart total is outside the effective limits of the requested payment type. The message has these limits. See [Merchant amount limits](#merchant-amount-limits). | No change. | Installment: show the message. Pay by invoice: hide the payment method. |
| `400` | `PaymentTypeNotAvailable` | The requested payment type is off in the connector configuration, or easyCredit does not offer it. See [PaymentTypeNotAvailable for pay by invoice](#paymenttypenotavailable-for-pay-by-invoice). A payment type that is off never returns `InvalidAmount`. | No change. | Hide the payment method. |
| `400` | `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems` | The cart has an excluded item for the requested payment type. See [Excluded cart items](#excluded-cart-items). | No change. | Show the message. The shopper can remove the item. |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed` | The connector could not load the excluded product types of the requested payment type from commercetools. It therefore could not check the cart items. | No change. | Show the message. Check the `view_product_types` scope and the processor logs. |
| `503` | `EasyCreditUnavailable` | The connector has no fresh easyCredit webshop configuration, see [Webshop configuration](#webshop-configuration). | No change. | Hide the payment method. Call again after `Retry-After` seconds. |
| `404` | `CartNotFound` | No cart exists for `cartId`. | No change. | Do not retry. Send the ID of an existing cart. |
| `401` | `invalid_token` | The session is missing, not valid or expired. | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |
| `500` | `General` | An unexpected error. | No change. | See [Error responses](./ErrorResponses.md#rules-for-the-shop). |

"No change" does not include the cleanup of an abandoned express attempt, see [Side effects](#side-effects).

Example for a webshop with installment limits of 200 € to 10.000 €:

```json
{
  "message": "Die Summe des Warenkorbs muss zwischen 200€ und 10.000€ liegen.",
  "statusCode": 400,
  "errors": [
    {
      "code": "InvalidAmount",
      "message": "Die Summe des Warenkorbs muss zwischen 200€ und 10.000€ liegen.",
      "fields": {
        "webShopId": "<webShopId>"
      }
    }
  ]
}
```

## Side effects

This call is a `GET`, but it can change the cart. The cart of the session can still hold the placeholder address of an express attempt that is over. Then the connector [ends that attempt](./AuthorizePayment.md#ends-the-attempt) and removes its payment from the cart. The connector does this before it checks the cart, and the change stays also if the call then returns an error.

- The connector does this only for the cart of the session (`X-Session-Id`). For another `cartId`, the connector checks the cart as it is.
- The connector does not end an attempt that easyCredit can still authorize, or that is still open on the easyCredit page. For the rules, see [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt).
- If this cleanup fails, the connector logs a warning (`Could not end the abandoned express attempt of the cart`) and continues. The address check then reports the placeholder.

## How it works

### Workflow

1. **Check the payment type:** The requested payment type can be off in the connector configuration (`INSTALLMENT_PAYMENT_ENABLED=0` or `BILL_PAYMENT_ENABLED=0`). Then the call returns `PaymentTypeNotAvailable` and the connector does not read the cart.
2. **Get the cart:** The connector gets the cart with the `cartId`. If the cart holds an abandoned express placeholder, the connector first ends that attempt, see [Side effects](#side-effects).
3. **Get the webshop configuration:** The connector gets the activation status and the limits of each payment type from easyCredit (`GET /payment/v3/webshop/{webShopId}`). See [Webshop configuration](#webshop-configuration).
4. **Check the availability:** The connector checks the availability of the requested payment type: activation, limits and excluded cart items. See [Payment type availability](#payment-type-availability).
5. **Check the cart:** If the requested payment type is available, the connector checks the addresses, the currency and the shopper (private persons only). The availability errors come first, so that an address or currency error does not hide them. The call therefore never returns `InvalidAmount` or `PaymentTypeNotAvailable` together with an address, currency or customer error.
6. **Return the result:** If the connector can offer the requested payment type, the call returns `200`. Otherwise it returns `400` or `503` with the reason, see [Error responses](#error-responses).

[Create Payment](./CreatePayment.md) runs the same checks for the payment type that you send to it.

### Payment type availability

The connector offers a payment type only if all conditions in its row are true:

| Payment type | Connector configuration | easyCredit webshop configuration | Cart total | Cart items |
| --- | --- | --- | --- | --- |
| `INSTALLMENT_PAYMENT` | `INSTALLMENT_PAYMENT_ENABLED` is `1` (default) | `availability` and `installmentPaymentActive` are `true` | Within the installment limits | No excluded item for installment |
| `BILL_PAYMENT` | `BILL_PAYMENT_ENABLED` is `1` | `availability` and `billPaymentActive` are `true` | Within the pay by invoice limits | No excluded item for pay by invoice |

- **Limits:** easyCredit defines the limits for each webshop in EUR: `minInstallmentValue` and `maxInstallmentValue` for installment, `minBillingValue` and `maxBillingValue` for pay by invoice. The merchant can narrow them for each payment type, see [Merchant amount limits](#merchant-amount-limits). There are no default limits.
- **Cart items:** the cart has no line item of an excluded product type, and no excluded custom line item. The product type lookup must succeed, unless an excluded custom line item already excludes the cart. See [Excluded cart items](#excluded-cart-items).
- **Fresh configuration:** both payment types need a fresh easyCredit webshop configuration. If the connector has no fresh webshop configuration, it offers no payment type, see [Webshop configuration](#webshop-configuration).
- **Both payment types off:** if both `INSTALLMENT_PAYMENT_ENABLED=0` and `BILL_PAYMENT_ENABLED=0`, the connector offers no easyCredit payment method. It logs a warning at startup.

After the availability check, the connector checks the cart:

- For both payment types, the billing and shipping address must be identical and in Germany. Identical means the same `firstName`, `lastName`, `email`, `phone`, `mobile`, `streetName`, `streetNumber`, `additionalStreetInfo`, `postalCode`, `city` and `country`.
- For pay by invoice, this applies to each shipping address of the cart. This includes all addresses with `shippingMode: Multiple` and the item shipping addresses that line items ship to.
- The connector offers both payment types only to private persons. It refuses a cart with a Business Unit or a `company` in the billing address or in any shipping address of the cart with `CorporateCustomerNotAllowed`. For both payment types, this includes all addresses with `shippingMode: Multiple` and the item shipping addresses that line items ship to.

### Excluded cart items

You can exclude each payment type for vouchers and other non-physical items. The merchant configures two lists for each payment type. Each payment type uses only its own lists. For the format of the lists, see [Configure processor settings](../processor/README.md#configure-processor-settings).

| Payment type | Product type keys | Custom line item slugs or keys |
| --- | --- | --- |
| `INSTALLMENT_PAYMENT` | `INSTALLMENT_PAYMENT_EXCLUDED_PRODUCT_TYPES` | `INSTALLMENT_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS` |
| `BILL_PAYMENT` | `BILL_PAYMENT_EXCLUDED_PRODUCT_TYPES` | `BILL_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS` |

A cart with at least one line item of an excluded product type cannot use that payment type. This is also true if the cart has physical products. A cart with a custom line item whose `slug` or `key` is in the list also cannot use that payment type. Use the custom line item list for items without a product type. Empty lists (the default) exclude nothing.

The connector resolves the product type keys to IDs in one query with the `view_product_types` scope. Keep the list short. If the list has more than 500 keys or the query URL is too long for commercetools, the lookup always fails. The lookup runs for each payment type. The connector caches each result for `WEBSHOP_CACHE_TTL` seconds:

- If a configured key does not exist, the connector logs a warning and does not cache the result. A product type that you create later then applies on the next request. Until you fix the key or create the product type, each check runs the query and logs the warning.
- If you delete a product type and create it again with the same key, the product type gets a new ID. The connector excludes its line items only after the cache expires or the connector restarts.

If the lookup fails (for example, because of a missing scope or a commercetools outage), the connector does not offer the payment type ([fail closed](./CommercetoolsFrontendIntegration.md#terms)) and logs the error. The connector excludes a cart with a matching excluded custom line item without the lookup. That cart gets `InstallmentPaymentExcludedItems` or `BillPaymentExcludedItems`, never `InstallmentPaymentCheckFailed` or `BillPaymentCheckFailed`, also if the lookup would fail. The connector logs each exclusion at info level (`Payment type is excluded for the cart items`). The log has the cart ID, the payment type, the matching product type keys and the slugs of the matching custom line items.

| Payment type | Excluded items | Lookup failed |
| --- | --- | --- |
| `INSTALLMENT_PAYMENT` | `400 InstallmentPaymentExcludedItems` | `503 InstallmentPaymentCheckFailed` |
| `BILL_PAYMENT` | `400 BillPaymentExcludedItems` | `503 BillPaymentCheckFailed` |

Both errors come before `InvalidAmount`. The check runs only if the payment type is otherwise enabled. The connector checks the requested payment type in this call, in `POST /payments` and when the shopper switches to it on the easyCredit page. This call also checks the other payment type, but only to report it. An exclusion of the other payment type does not change the status of this call. It only sets `available` of that payment type to `false`.

### Merchant amount limits

The merchant can narrow the easyCredit order value limits for each payment type. All four settings are optional. You can set only a minimum, only a maximum or both. For the format of the values, see [Configure processor settings](../processor/README.md#configure-processor-settings).

| Payment type | Minimum | Maximum |
| --- | --- | --- |
| `INSTALLMENT_PAYMENT` | `INSTALLMENT_PAYMENT_MIN_AMOUNT` | `INSTALLMENT_PAYMENT_MAX_AMOUNT` |
| `BILL_PAYMENT` | `BILL_PAYMENT_MIN_AMOUNT` | `BILL_PAYMENT_MAX_AMOUNT` |

The connector uses the narrower value on each side. The effective minimum is the higher of the merchant minimum and the easyCredit minimum. The effective maximum is the lower of the merchant maximum and the easyCredit maximum. The merchant limits never extend the easyCredit limits. Example: easyCredit allows pay by invoice from 50 to 5000 EUR, and `BILL_PAYMENT_MIN_AMOUNT=100`. The connector then offers pay by invoice from 100 to 5000 EUR.

The effective limits apply everywhere the connector checks the cart total:

- this call, including `minAmount` and `maxAmount` in the response,
- [Create Payment](./CreatePayment.md) and [Create Express Payment](./CreateExpressPayment.md),
- the check after the shopper switches the payment type on the easyCredit page,
- the widget, see [Pay by invoice in the widget](./WebComponents.md#pay-by-invoice-in-the-widget).

A cart total outside the effective limits returns `400 InvalidAmount`. The message has the effective limits, for example "Die Summe des Warenkorbs muss zwischen 100€ und 5.000€ liegen.". The connector therefore also refuses a request that skips the storefront check.

If the merchant limits of a payment type are not valid, the connector ignores both values and uses the easyCredit limits, see [Configure processor settings](../processor/README.md#configure-processor-settings). If the merchant range does not overlap the easyCredit limits, the connector also uses the easyCredit limits of that payment type. For example, `BILL_PAYMENT_MIN_AMOUNT=6000` while easyCredit allows at most 5000 EUR. The connector logs a warning on the first check with these limits. It does not warn for a payment type that is disabled.

### Webshop configuration

- The response, the retry window and the in-flight request are separate for each `webShopId`. The connector caches the response for `WEBSHOP_CACHE_TTL` seconds, see [Configure processor settings](../processor/README.md#configure-processor-settings).
- `installmentPaymentActive`, `minInstallmentValue` and `maxInstallmentValue` must be present with the correct type (boolean or number). Limits must not be negative. A minimum must not be above its maximum. Otherwise the connector treats the response as not valid.
- If `availability` is missing, the connector treats the webshop as available and logs a warning.
- The connector validates the pay by invoice fields `billPaymentActive`, `minBillingValue` and `maxBillingValue` separately. If one of them is missing, `null` or not valid (wrong type, negative, minimum above maximum), the connector does not offer pay by invoice. Installment is not affected.
- If the connector has no fresh response, it offers no payment type ([fail closed](./CommercetoolsFrontendIntegration.md#terms)). The call returns `503 EasyCreditUnavailable` with a `Retry-After` header. This covers a temporary failure (network error, timeout after 10 seconds, `5xx`, `408` or `429`), any other `4xx` (for example, revoked credentials) and an invalid installment configuration. The connector never uses an expired response again after a failed refresh. It logs the failure as an error.
- A fresh response that reports a deactivation returns `400 PaymentTypeNotAvailable` as usual.
- A failed request sets a 30-second window before the next background retry. Checkouts in that time get the last result. They get `503 EasyCreditUnavailable` and do not wait for easyCredit.

### PaymentTypeNotAvailable for pay by invoice

The call returns the same `PaymentTypeNotAvailable` response for all these causes:

- `BILL_PAYMENT_ENABLED` is not `1` in the connector.
- easyCredit reports `availability: false` or `billPaymentActive: false` for the webshop.
- The pay by invoice configuration of the webshop is missing or not valid, see [Webshop configuration](#webshop-configuration).

To find the cause, first make sure that `BILL_PAYMENT_ENABLED` is `1` in the connector. Then make sure that easyCredit activated pay by invoice for the webshop and that its pay by invoice configuration is valid. For installment, the causes are `INSTALLMENT_PAYMENT_ENABLED=0`, `availability: false` or `installmentPaymentActive: false`.
