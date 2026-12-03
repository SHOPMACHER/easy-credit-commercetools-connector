# Create Express Payment

* [Differences to Create Payment](#differences-to-create-payment)
* [Placeholder address](#placeholder-address)
* [Shipping costs](#shipping-costs)
* [Customer relationship](#customer-relationship)
* [Stored express flag](#stored-express-flag)
* [Second express click](#second-express-click)
* [Check the payment types](#check-the-payment-types)
* [Example request](#request)
* [Response Format](#success-response)
* [Error response](#error-response)

## Overview
This API starts an easyCredit express checkout from the product page or the cart. The easyCredit transaction is created without customer and address data: the shopper enters both on the easyCredit payment page. The optional `paymentType` selects `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`.

Everything that is not listed below works as in [Create Payment](./CreatePayment.md): payment type availability, excluded cart items, cart freeze, cleanup on failure and the CT `Authorization` transaction.
<br />

## Conditions

1. The session must be authenticated, and a valid session token must be included in the request.
2. The session must belong to a cart with shipping mode `Single`. For an express checkout from the product page, the shop puts the product into this cart before calling the API. The cart may have no addresses and no email.
3. The post-deploy script must have created the payment custom type, see [Stored express flag](#stored-express-flag).
<br />

## Differences to Create Payment

| | Create Payment | Create Express Payment |
| --- | --- | --- |
| Cart | `cartId` from the request body | Cart of the session, a `cartId` in the body is ignored |
| Shipping mode | `Single` or `Multiple` | `Single` only, `Multiple` returns `400 ExpressShippingModeNotSupported` |
| Address check | Identical, complete billing and shipping address in `DE` | Not checked here, the address is entered on the easyCredit payment page. The authorization checks it, see [Authorize Payment](./AuthorizePayment.md#express-payments) |
| Private customer check (`BILL_PAYMENT`) | Business Unit and company in the addresses | Business Unit only |
| easyCredit transaction | Sends `customer`, `invoiceAddress` and `shippingAddress` from the cart | Sends none of them |
| `customerRelationship` | Required in the body and passed to easyCredit | Derived from commercetools, a value in the body is ignored, see [Customer relationship](#customer-relationship) |
| Redirect links | Any string, unless `REDIRECT_ALLOWED_HOSTS` is set, see [Redirect links](./CreatePayment.md#redirect-links) | Always checked, see [Redirect links](./CreatePayment.md#redirect-links) |
| CT payment | No custom type | Payment custom type with `easyCreditExpress: true`, see [Stored express flag](#stored-express-flag) |
| Cart freeze | See [Cart freeze](./CreatePayment.md#cart-freeze) | Same: the cart stays `Active` until the authorization. A cart without shipping address first gets a placeholder, see [Placeholder address](#placeholder-address), and a cart without shipping method gets the default one, see [Shipping costs](#shipping-costs) |

The currency, the payment type availability, the limits and the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items) are checked against the cart exactly as in Create Payment. The `paymentType` sent by the express button is only a selection.

The amount check uses the cart total after the default shipping method is set, see [Shipping costs](#shipping-costs).

`urlCancellation` and `urlDenial` are routed through the connector, which releases the cart before it redirects, see [Cancel Payment](./CancelPayment.md). The webhook link carries a signature of the target, so the connector redirects only to the link given here. Which hosts these links may point to is only limited with `REDIRECT_ALLOWED_HOSTS`, see [Redirect links](./CreatePayment.md#redirect-links). `urlSuccess` is passed to easyCredit and should point to the express return page of the shop. That page calls [Express Return](./ExpressReturn.md), which takes over the customer data, sets the shipping method and syncs the amount. The connector cannot check which page it is. A page that authorizes the payment without taking over the address from easyCredit gets `400 ExpressAddressMissing`, so the placeholder can never end up in an order.
<br />

## Placeholder address

commercetools sets a shipping method only on a cart with a shipping address, and freezes only such a cart (checked against commercetools on 2026-11-30: `400 InvalidOperation`, "Shipping address is not set."). A cart without one therefore gets the placeholder `{ "country": "DE" }`, in the same update that sets the shipping method, see [Shipping costs](#shipping-costs). The placeholder is replaced by the address from easyCredit in [Express Return](./ExpressReturn.md).

The cart stays `Active`, so the placeholder is on an editable cart while the shopper is on the easyCredit page and after a browser Back. Do not show it as the shopper's address: it holds only the country. If the shopper or the shop replaces it, the connector no longer treats it as its placeholder and does not remove it. Express Return sets the shipping method for the easyCredit address, and the authorization freezes the cart and syncs a total that changed after the return, see [Authorize Payment](./AuthorizePayment.md#express-payments).

The CT payment records in `easyCreditExpressPlaceholderAddress` whether the connector added the placeholder, and in `easyCreditExpressShippingMethod` which shipping method it set. When the attempt ends without an order, the connector puts the cart back as it was before the express click: it removes the placeholder and its shipping method, and unfreezes the cart if it is frozen, in the same update. This happens on cancel and denial, on `DECLINED`, `EXPIRED` and failed checks during the authorization, and when the create request itself fails. A shipping method set on the placeholder is removed too, because commercetools does not unset a shipping address while a shipping method is set. Without an address before the express click, the shopper can only have set it on the placeholder.

The cart keeps its shipping address if it no longer holds only the country (the express return or the shop replaced the placeholder), or if the shop had set it before the express click.
<br />

## Shipping costs

easyCredit finances the order value including shipping costs, and it rejects any later increase of a transaction (`PATCH` with a higher `orderValue`, checked in the sandbox on 2026-11-15). The amount sent here must therefore already include the shipping costs, as in TeamBank's Magento plugin (`prepareExpressCheckout`).

A cart without shipping method gets the default method that matches the cart, in the same update as the placeholder: for the placeholder `{ "country": "DE" }`, or for the shipping address the cart already has. A method the shopper already chose is kept. A cart the shop froze before the express click keeps its freeze: with `SoftFreeze` it gets the method in its own update, and with `HardFreeze`, which rejects `setShippingMethod`, a cart without a method is refused with `400 ShippingMethodMissing` before anything changes. Otherwise the return would always add shipping costs that easyCredit cannot accept. Without a matching method the cart gets none, and [Express Return](./ExpressReturn.md) abandons the attempt if no method matches the easyCredit address either.

Express Return keeps this method if it still matches the easyCredit address. If the total still rises after the return (another method, an address in another shipping zone), easyCredit rejects the update and the attempt ends with `400 AmountIncreaseNotPossible`, see [Express Return](./ExpressReturn.md#shipping-costs-and-amount-sync).

When the attempt ends without an order, the method the connector set is removed, also on a cart that had a shipping address before the express click. A method the shopper chose since (for example on the confirm page) stays, as does a method Express Return kept. A method Express Return swapped in counts as set by the connector.

### Abandoned attempt

If the shopper leaves the easyCredit page without cancelling, no callback arrives and the placeholder stays on the cart. The cart stays editable. The next request for the cart ends the attempt once it is over:

- A second express click discards it and the placeholder passes to the new attempt, see [Second express click](#second-express-click).
- The regular [Get Payment Method](./GetPaymentMethod.md) and [Create Payment](./CreatePayment.md) end it before they check the cart: the transaction is set to `Failure`, and one cart update removes the placeholder (and a shipping method set on it) and the payment from the cart, and unfreezes a frozen cart. They only do this for the cart of the session (`X-Session-Id`). For another `cartId` the cart is checked as it is.

Whether the attempt is over depends on its state, read from easyCredit for an `Initial` transaction:

| State | Get Payment Method | Create Payment |
| --- | --- | --- |
| `Failure` transaction, `DECLINED`, `EXPIRED`, unknown to easyCredit (`404`, `410`), or expired (`400 CONSTRAINT_VIOLATION` on `decision`) | Ends it | Ends it |
| `OPEN`: the shopper may still be on the easyCredit page | Keeps it | Ends it, as a new checkout does for [stale attempts](./CreatePayment.md#switching-in-the-shop-checkout) |
| `PREAUTHORIZED` (waits for the shop's authorize), `AUTHORIZED`, a `Pending` or `Success` transaction, or a failed lookup | Keeps it | `400 PaymentInProgress`, nothing is changed |

A kept attempt leaves the cart as it is, so Get Payment Method reports the placeholder like any incomplete address. easyCredit expires a transaction 30 minutes after the last activity of the shopper or a `PATCH` of the shop (checked in the sandbox on 2026-11-15), and then answers the lookup with `400 CONSTRAINT_VIOLATION` on `decision` instead of a status.

easyCredit reports `PREAUTHORIZED` as soon as its decision page shows, before the shopper clicks on to the shop, so closing the tab there leaves a `PREAUTHORIZED` attempt. The shopper is not stuck with it:

- Once the shop sets a real address on the cart, the placeholder is gone and Create Payment discards the attempt like any [stale attempt](./CreatePayment.md#switching-in-the-shop-checkout). The `PaymentInProgress` refusal above only applies while the placeholder is on the cart.
- A second express click discards it too, see [Second express click](#second-express-click).

Checked against the easyCredit sandbox on 2026-11-12.
<br />

## Customer relationship

easyCredit uses `customerRelationship` for its risk assessment. For express the connector builds it from commercetools, like TeamBank's own plugins for Shopware 6, WooCommerce and Magento 2, and ignores a value in the request body. The regular [Create Payment](./CreatePayment.md) still takes it from the body.

| Field | Guest (no `customerId`) | Logged-in customer |
| --- | --- | --- |
| `orderDoneWithLogin` | `false` | `true` |
| `numberOfOrders` | `0` | Orders of the customer in commercetools |
| `customerSince` | not sent | Date the account was created |
| `logisticsServiceProvider` | Name of the shipping method of the cart, at most 255 characters: the default method set before the transaction is created, see [Shipping costs](#shipping-costs). Not sent if no method matches. | Same |

easyCredit rejects a logged-in order without `customerSince`, so the connector always sends one:

- The account date needs the optional `view_customers` scope. Without it, the connector uses the date of the customer's first order, and today if there is none. These dates are never earlier than the account date, so they cannot make a customer look older than they are.
- If the orders cannot be read, `numberOfOrders` is `0` and a warning is logged.

Orders of a guest are not counted by email, because anyone can enter another shopper's email. `customerStatus`, `negativePaymentInformation` and `riskyItemsInShoppingCart` are not sent, as in TeamBank's plugins.
<br />

## Stored express flag

The CT payment gets the custom type configured in `PAYMENT_CUSTOM_TYPE_KEY` (default `easy-credit-payment`) with these fields:

| Field | Content |
| --- | --- |
| `easyCreditExpress` | Boolean, always `true`. |
| `easyCreditExpressPlaceholderAddress` | Boolean, `true` if the connector added the placeholder address, see [Placeholder address](#placeholder-address). |
| `easyCreditExpressShippingMethod` | String, id of the shipping method the connector set at init or at the return, see [Shipping costs](#shipping-costs). Not set when the cart kept its own method. |

The post-deploy script creates the type, or adds missing fields to an existing type with this key, so the type can be shared with other connectors. The existing type must include `payment` in its `resourceTypeIds`, otherwise the deployment fails.

**Existing deployments** get the type or the new field only when the post-deploy script runs again: redeploy the connector before the shop enables express. Until then this API and the [payment type check](#check-the-payment-types) answer `503 ExpressNotConfigured` before the cart is read or changed, and the connector logs that the type is missing. The regular Create Payment is not affected.

Payments created with [Create Payment](./CreatePayment.md) carry no custom type.
<br />

## Second express click

A second express click for the same cart while the first easyCredit page is still open discards the first attempt, as described in [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout). A placeholder the first attempt added stays and passes to the new attempt, which removes it if it ends without an order.

If the shopper then cancels in the tab of the first attempt, the cancel webhook finds a `Failure` transaction. It does not change the transaction and redirects to `urlCancellation`. The discarded payment is no longer on the cart, so the cart of the new attempt stays as it is, see [Cancel Payment](./CancelPayment.md#already-failed-attempt).
<br />

## Check the payment types

[Get Payment Method](./GetPaymentMethod.md) validates the addresses, so it always fails for an express cart. Use the express variant to decide which express buttons to show:

**HTTP Method:** `GET`  
**URL:** `https://your-api-endpoint.com/payments/express/payment-method?paymentType=BILL_PAYMENT`  
**Headers:** `X-Session-Id: <session_id>`

It checks the cart of the session with the same rules as Create Express Payment and returns the same response and errors as [Get Payment Method](./GetPaymentMethod.md), plus `400 InvalidSession`, `400 ExpressShippingModeNotSupported` and `503 ExpressNotConfigured`. Hide the express buttons on any error. Call it once per payment type, as the checkout component does with Get Payment Method. `paymentType` defaults to `INSTALLMENT_PAYMENT`.

The [express button component](./WebComponents.md#express-button-component) of the enabler does this for the cart placement. On the product page it uses the payment types of `GET /operations/widget-enabled?productTypeId=<uuid>` instead. They already leave out the types that exclude the product type.
<br />

## Example URL Call

### Request

**HTTP Method:** `POST`  
**URL:** `https://your-api-endpoint.com/payments/express`  
**Headers:**
```http
X-Session-Id: <session_id>
Content-Type: application/json
```

**Parameters:**

```json
{
    // optional, defaults to INSTALLMENT_PAYMENT. Use BILL_PAYMENT for pay by invoice
    "paymentType": "INSTALLMENT_PAYMENT",
    "redirectLinks": {
        "urlSuccess": "https://example.com/express/return",
        "urlCancellation": "https://example.com/cart",
        "urlDenial": "https://example.com/cart"
    }
}
```

A `customerRelationship` in the body is ignored. The connector derives it, see [Customer relationship](#customer-relationship).

### Response Format

#### Success Response:

Same as [Create Payment](./CreatePayment.md#success-response). The shop redirects the shopper to `redirectUrl`.

#### Error Response

| Status | Code | Reason |
| --- | --- | --- |
| 400 | `InvalidSession` | The session has no cart. |
| 400 | `RequiredField` | `redirectLinks` or one of its links is missing. |
| 400 | `InvalidField` | A link is not an absolute `http` or `https` URL, contains a user name or password, whitespace, a control character or a backslash, or points to a host that is not in `REDIRECT_ALLOWED_HOSTS`. |
| 400 | `InvalidJsonInput` | The body does not match the schema in another way, for example an unknown `paymentType` or a link that is not a string. |
| 400 | `ExpressShippingModeNotSupported` | The cart has shipping mode `Multiple`. |
| 400 | `InvalidCurrency`, `CorporateCustomerNotAllowed`, `InvalidAmount`, `PaymentTypeNotAvailable`, `BillPaymentExcludedItems`, `TransactionNotSuccess`, `PaymentInProgress` | Same as [Create Payment](./CreatePayment.md#error-response-400). |
| 503 | `ExpressNotConfigured` | The payment custom type is missing or lacks a field. Redeploy the connector, see [Stored express flag](#stored-express-flag). |
| 503 | `BillPaymentCheckFailed`, `EasyCreditUnavailable` | Same as [Create Payment](./CreatePayment.md#error-response-4xx). |

The address codes `InvalidBillingAddress`, `InvalidShippingAddress`, `AddressesUnmatched` and `InvalidAddress` are never returned.
