# Create Payment

For the terms in this document (EC, CT, easyCredit status values, cart freeze), see [Terms](./CommercetoolsFrontendIntegration.md#terms).

* [Create payment workflow](#workflow)
* [Example request](#request)
* [Switching in the shop checkout](#switching-in-the-shop-checkout)
* [Switching on the easyCredit page](#switching-on-the-easycredit-page)
* [Redirect links](#redirect-links)
* [Response Format](#success-response)
* [Error response](#error-response-4xx)

## Overview
This API creates payment details from CommerceTools. It uses the `cartId`, the necessary `redirectLinks` and the `customerRelationship` data. The optional `paymentType` selects `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`.

For an express checkout from the product page or the cart, without addresses, see [Create Express Payment](./CreateExpressPayment.md).
<br />

## Conditions

To use this function, these conditions must be true:

1. You give a valid `cartId` that belongs to a cart in CommerceTools.
2. The session is authenticated. The request has a valid session token.
<br />

## Workflow

1. **Get `cart`**: Get the CT `cart` instance with the `cartId`. If the selected payment type is off in the connector configuration (`INSTALLMENT_PAYMENT_ENABLED=0` or `BILL_PAYMENT_ENABLED=0`), the connector rejects the request before it reads the cart. If the cart of the session holds the placeholder address of an abandoned express attempt, the connector first ends that attempt. While easyCredit can still authorize the attempt, the connector refuses the request with `400 PaymentInProgress`. See [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt).
2. **Check payment type availability, then the cart**: The connector checks the selected payment type, see [Payment type availability](#payment-type-availability). Then the connector validates the addresses and the currency. The connector gets the cart again for this request. It therefore also checks items that you added after the GET payment method call.
3. **Discard stale attempts**: The connector discards or refuses earlier easyCredit payments on the cart, see [Switching in the shop checkout](#switching-in-the-shop-checkout). The cart stays `Active`, see [Cart freeze](#cart-freeze).
4. **Create CT Payment**: Create the payment from the cart and attach it to the cart. `paymentMethodInfo` records the selected type, see [Stored payment method](#stored-payment-method).
5. **Create EC transaction**: Convert the CT data into EC data (the `paymentType` included). Create the transaction. `paymentSwitchPossible` is `true` only if both payment types are on (`BILL_PAYMENT_ENABLED=1` and `INSTALLMENT_PAYMENT_ENABLED` not `0`). The connector then supports a switch between installment and pay by invoice, if easyCredit offers one on its page. See [Switching on the easyCredit page](#switching-on-the-easycredit-page).
6. **Add CT transaction**: Add an `Authorization` transaction to the CT payment. Its `interactionId` is the easyCredit `transactionId`. The `technicalTransactionId` is in a custom field. The state is `Initial`. If easyCredit answers with a negative decision, the state is `Failure`. The API then returns `400 TransactionNotSuccess`.

## Stored payment method

The `paymentType` is only a selector. The connector validates it on the server and stores it on the CT payment:

| `paymentMethodInfo` field | Value |
| --- | --- |
| `paymentInterface` | `easycredit` (no change: payment lookup and validation use this field) |
| `method` | `easycredit` for installment, as in earlier versions, or `BILL_PAYMENT` |
| `name` | `{ "de": "easyCredit Ratenkauf" }` or `{ "de": "easyCredit Rechnung" }` |

The connector treats every `method` other than `BILL_PAYMENT` as `INSTALLMENT_PAYMENT`. Some order flows identify easyCredit payments with `method === 'easycredit'`. These flows keep working for installment, but they miss pay by invoice. Use `paymentInterface` to find all easyCredit payments.
<br />

## Cart freeze

**No freeze at creation.** The connector does not freeze the cart when it creates the payment. The shopper can still change the cart, also after leaving the easyCredit page with the browser Back button. A cart that the shop froze before keeps its freeze and its strategy.

**Freeze at authorization.** [Authorize Payment](./AuthorizePayment.md#workflow) freezes the cart with the default strategy (`SoftFreeze`) before it checks it. It then checks that the cart total, the CT transaction amount and the easyCredit order value are identical, and validates the cart again for the final payment type. If the cart changed after the payment started, the connector rejects the payment, for example with `400 AmountMismatch`, sets the transaction to `Failure` and unfreezes the cart. The shopper then starts the easyCredit payment again.

**Freeze of an earlier attempt.** If the authorization request of an attempt failed, its cart stays frozen, because easyCredit may have received the request. A later Create Payment for the cart asks easyCredit first. If easyCredit did not authorize the earlier attempt, the connector discards it and unfreezes the cart, because the connector froze it (`easyCreditCartFrozen`, see [Transaction custom fields](#transaction-custom-fields)). A cart the shop froze is frozen again with its strategy.

**Checks after a cart change.** If the stale-attempt cleanup, the express defaults or attaching the payment change the cart, and the total, the currency or the line items differ, the connector validates the cart again. Unfreezing a cart the shop froze can reprice it, and a shipping method adds costs. commercetools recalculates an `Active` cart with every update, so a price or discount that changed since the last cart update applies when the connector attaches the payment. The connector validates:

- the limits
- the payment type availability
- the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items)

If this validation fails, the connector starts no easyCredit transaction and removes what it added to the cart. If attaching the payment changed the total, the connector sets the `amountPlanned` of the payment to the new total, so it matches the `Authorization` transaction and the refund limit.

**Cleanup after a failure.**

- If a validation before the first cart change fails (addresses, currency, payment type availability), the cart stays as it is.
- Until the connector writes the CT `Authorization` transaction, the CT payment is an orphan on the cart. If the easyCredit call fails, or the write of that transaction fails, the connector removes the payment from the cart.
- A negative decision writes a `Failure` transaction. The payment stays on the cart.
- For an express payment, the connector also removes the placeholder address and the shipping method it added, see [Placeholder address](./CreateExpressPayment.md#placeholder-address).
- A cart that the shop froze is unfrozen in the same update.
- If this cleanup fails, the connector only logs it and returns the original error.
<br />

## Switching in the shop checkout

If the shopper changes the payment method in the shop checkout, the shop calls this endpoint again for the same cart. The cart can still hold the earlier easyCredit payment. The connector does not reuse that payment. It replaces it. The connector does this after the cart validation succeeds (a rejected request leaves the cart as it is). It checks every payment of the cart whose `paymentMethodInfo.paymentInterface` is `easycredit` (not case-sensitive). There are two passes.

Pass 1 only reads, so a refusal changes nothing:

| Earlier payment | Result |
| --- | --- |
| No `Authorization` transaction, or the transaction is `Failure` | Ignored. The payment stays on the cart. |
| Transaction `Pending` or `Success` | `400 PaymentInProgress`. |
| Transaction `Initial` and easyCredit (5 second limit) reports `AUTHORIZED` | `400 PaymentInProgress`. |
| Transaction `Initial` and easyCredit answers `404` or `410` (the transaction is gone, for example because a newer one invalidated it) or `400 CONSTRAINT_VIOLATION` on `decision` (expired), or any status other than `AUTHORIZED` (for example `OPEN`, `PREAUTHORIZED`, `DECLINED`, `EXPIRED`) | Stale. The connector discards it. |
| Transaction `Initial` and the easyCredit lookup fails for any other reason (network error, timeout, `5xx`) | `400 PaymentInProgress`. |

Pass 2 runs only if at least one attempt is stale.

- The connector sets the transaction of every stale attempt to `Failure`, but only if it is still `Initial`. An attempt that is already `Failure` counts as done. This occurs, for example, when the cancel webhook ran in between.
- If an attempt is no longer `Initial`, pass 2 refuses with `400 PaymentInProgress`. The connector does not fail or remove that attempt. An example: the attempt moved to `Pending` or `Success` after pass 1, because the connector sent an authorization request and wrote `Pending`.
- This check is not airtight. An attempt that the connector discards while an authorize call sends its request gets `Failure`, but easyCredit can still authorize it. For this window and its log messages, see [Authorize Payment](./AuthorizePayment.md#workflow), step 5.
- If pass 2 refuses with `400 PaymentInProgress`, the stale attempts that the connector handled earlier in the same loop already have a `Failure` transaction. They stay attached to the cart. A retry ignores `Failure` attempts.
- If pass 2 does not refuse, one cart update removes all stale payments. For a cart that the shop froze, the connector unfreezes it before this and freezes it again with its previous strategy in the same update.
- Creating the new payment continues as described in the [workflow](#workflow). This includes the new validation if unfreezing repriced the cart, see [Cart freeze](#cart-freeze).

The connector cannot see other payment methods. If the shopper switches to a payment method that is not easyCredit, the shop should call the cancel webhook for an `Initial` attempt. The cart is not frozen, so the checkout works without it, but the call ends the attempt and removes an express placeholder, see [Cancel Payment](./CancelPayment.md#switching-to-another-payment-method). This endpoint refuses an attempt that is `Pending` with `PaymentInProgress`. Do not cancel it automatically, because easyCredit can still authorize it. Wait until the attempt is decided, see [Timeout handling](./AuthorizePayment.md#timeout-handling), or let the [order recovery job](./CommercetoolsFrontendIntegration.md#order-recovery-job) complete it. If an attempt stays `Pending`, see [Settle a stuck Pending payment](./CancelPayment.md#settle-a-stuck-pending-payment).
<br />

## Switching on the easyCredit page

When both payment types are on (`BILL_PAYMENT_ENABLED=1` and `INSTALLMENT_PAYMENT_ENABLED` not `0`), every `POST /transaction` to easyCredit has `paymentSwitchPossible: true`. The connector supports a switch between installment and pay by invoice, if easyCredit offers one on its page.

The easyCredit API has the transaction field `paymentSwitchPossible` and the endpoint `switchPaymentMethod`, see the [easyCredit API definition](https://ratenkauf.easycredit.de/api/payment/v3/openapi). The easyCredit sandbox page did not offer a switch on 2026-10-26 (checked: financing terms, data entry, decision pages, plan editor, info FAQ). The page also did not offer a switch on 2026-11-12, although the easyCredit API reported `paymentSwitchPossible` `true` for the invoice transaction. No page of the flow offered a switch, the last page included, and `paymentType` stayed `BILL_PAYMENT`. On 2026-11-25, the sync was tested in the sandbox with `switchPaymentMethod` instead of the page. The test switched a `PREAUTHORIZED` installment transaction to pay by invoice. easyCredit then reset the decision, and the decision was made again on the easyCredit page. The connector wrote `BILL_PAYMENT` to the CT payment and authorized it. With a cart total outside the invoice limits, the connector failed the transaction and unfroze the cart. A switch from pay by invoice to installment and a switch on the page itself are not tested. When your deployment gets its first switch on the page, check that the CT payment shows the final type.

The connector does not learn about a switch from a redirect: `urlSuccess` goes straight to the shop. It reads the final payment type from easyCredit in these cases:

- The shop calls [Get Payment](./GetPayment.md) or [Authorize Payment](./AuthorizePayment.md).
- The easyCredit callback arrives.

The connector validates the final type again for the cart before the authorization, see [Authorize Payment](./AuthorizePayment.md#sync-the-final-payment-type). A shopper who gets a switch offer can pick pay by invoice after the credit check, even if the cart fails one of its rules. The connector then rejects the authorization. With `BILL_PAYMENT_ENABLED=0` or `INSTALLMENT_PAYMENT_ENABLED=0`, the flag is `false`. easyCredit then offers no switch, so a shopper cannot switch to a payment type that is off. With `BILL_PAYMENT_ENABLED=0`, installment payments behave as in earlier versions.
<br />

## Redirect links

The shopper's browser is sent to `urlSuccess` by easyCredit, and to `urlCancellation` and `urlDenial` by the connector's cancel webhook. The webhook link is signed, so it only redirects to the link of its payment, see [Cancel Payment](./CancelPayment.md). Which links a payment may carry is set by the request.

With `REDIRECT_ALLOWED_HOSTS` set (comma-separated host names, for example `shop.example.com,www.shop.example.com`), every link of Create Payment and [Create Express Payment](./CreateExpressPayment.md) must be an absolute `http` or `https` URL on one of these hosts, without user name or password, whitespace, control characters or backslashes. Otherwise the request returns `400 InvalidField` before the cart is read. The connector stores and signs the link in its parsed form, for example `https://shop.example.com/` for `https://SHOP.example.com`.

Without `REDIRECT_ALLOWED_HOSTS`, Create Payment passes the links on as before, including relative links, and Create Express Payment applies the same format checks without the host check. Anyone with a valid session can then create a payment whose cancel link sends the shopper to any site, so set `REDIRECT_ALLOWED_HOSTS` in production.

## Transaction custom fields

The `Authorization` transaction has custom fields of one shared custom type. Its key is `TRANSACTION_CUSTOM_TYPE_KEY` (default `easy-credit-technical-transaction-id`). The post-deploy script creates the type or adds missing field definitions:

| Field | Type | Content |
| --- | --- | --- |
| `easyCreditTechnicalTransactionId` | String | easyCredit `technicalTransactionId`. The connector sets it when it creates the transaction. |
| `easyCreditInterest` | Number | `decision.interest` from easyCredit, in EUR. Only for installment payments. |
| `easyCreditTotalValue` | Number | `decision.totalValue` from easyCredit, in EUR. Only for installment payments. |
| `easyCreditCartFrozen` | Boolean | `true` when [Authorize Payment](./AuthorizePayment.md#workflow) froze the cart for this attempt. A new attempt on the cart then releases that freeze, while a freeze of the shop stays. `false` while the connector unfreezes the cart; removed once the cart is unfrozen. |
| `easyCreditAuthorizationSent` | Boolean | `true` once Authorize Payment is about to send the authorization request. A parallel authorize call for the same payment then keeps the cart frozen. |
| `easyCreditAddressHash` | String | Regular payments only: a hash of the billing and shipping address that Create Payment sent to easyCredit. [Authorize Payment](./AuthorizePayment.md#workflow) refuses the cart if its addresses no longer match. |

The connector writes the interest fields when [Get Payment](./GetPayment.md), [Authorize Payment](./AuthorizePayment.md) or the easyCredit callback reads the easyCredit transaction. It writes them when they differ from the stored values. This also covers a changed term on the easyCredit page without a type switch. A switch to pay by invoice removes them.

The interest fields are for information only. There is no interest line item in the cart: the cart total must equal the easyCredit `orderValue`, which excludes interest, and the authorization rejects any other total. The `Charge` transaction that [Capture Payment](./CapturePayment.md) adds copies only `easyCreditTechnicalTransactionId`. The interest fields stay on the `Authorization` transaction. It holds the credit terms that the shopper agreed to. To show the interest on the storefront, see [Get Payment](./GetPayment.md#showing-the-interest-on-the-storefront).

**Existing deployments** get the two interest field definitions from the post-deploy script of the 1.1.0 deployment. To check that this step succeeded, see the [upgrade notes](../CHANGELOG.md#details). Until the fields exist, the write of the fields fails. On every installment Get Payment or Authorize Payment call, the connector logs a warning (`Failed to record the interest and total value on the transaction`). From `updatePayment`, it also logs an error (`Error in updatePayment`). Nothing else changes.
<br />

## Payment type availability

For the selected payment type, the connector runs the same check as [Get Payment Method](./GetPaymentMethod.md#payment-type-availability), with the same error codes and the same order. If the check fails, the connector rejects the request before it changes a cart or a payment. For the limits, the caching and the retries, see [Webshop configuration](./GetPaymentMethod.md#webshop-configuration). The merchant can narrow the limits for each payment type, see [Merchant amount limits](./GetPaymentMethod.md#merchant-amount-limits).

The request field `paymentType` is optional. It defaults to `INSTALLMENT_PAYMENT`. A request without it is therefore rejected with `PaymentTypeNotAvailable` if `INSTALLMENT_PAYMENT_ENABLED=0`. The body schema rejects any other value with `400 InvalidJsonInput`. The checkout component sends the payment type that it was built with.

The billing address must be complete for both payment types. See the `InvalidAddress` error below.
<br />

## Example URL Call

To create a payment, call this URL. Include the session header for authentication.

### Request

**HTTP Method:** `POST`  
**URL:** `https://your-api-endpoint.com/payments/`  
**Headers:**
```http
X-Session-Id: <session_id>
Content-Type: application/json
```

To get the `X-Session-Id`, see the [CommerceTools Sessions API documentation](https://docs.commercetools.com/checkout/installing-checkout#create-checkout-sessions).

**Parameters:**

| Field | Rule |
| --- | --- |
| `cartId` | The ID of a valid cart. A valid cart has a total amount within the limits of the selected payment type (from the easyCredit webshop configuration). It has identical, complete billing and shipping addresses in Germany. |
| `paymentType` | Optional. The default is `INSTALLMENT_PAYMENT`. Use `BILL_PAYMENT` for pay by invoice. |

```json
{
    "cartId": "YOUR_CART_ID",
    "paymentType": "INSTALLMENT_PAYMENT",
    "redirectLinks": {
        "urlSuccess": "https://example.com/success",
        "urlCancellation": "https://example.com/cancellation",
        "urlDenial": "https://example.com/denial"
    },
    "customerRelationship": {
        "customerStatus": "NEW_CUSTOMER",
        "customerSince": "yyyy-MM-dd",
        "numberOfOrders": 0
    }
}
```

### Response Format

#### Success Response:

If the connector creates the payment, the API returns a `201 Created` response with this structure:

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

#### Error Response 4xx:  

If the session token is missing, not valid or expired, the API returns `401` with the code `invalid_token`. If no cart exists for `cartId`, the API returns a `404 Not found` error:

```json
{
    "message": "The Resource with ID '35c84223c-d598-4d76-a059-ed5b3da396b7' was not found.",
    "statusCode": 404,
    "errors": [
        {
            "code": 404,
            "message": "The Resource with ID '35c84223c-d598-4d76-a059-ed5b3da396b7' was not found.",
            "fields": [
                {
                    "code": "ResourceNotFound",
                    "message": "The Resource with ID '35c84223c-d598-4d76-a059-ed5b3da396b7' was not found."
                }
            ]
        }
    ]
}
```

#### Error Response 400:

If the cart fails validation, the API returns a `400 Bad Request` error. The checks run in the same order as in [Get Payment Method](./GetPaymentMethod.md#workflow). For both payment types, the payment type checks run first. Then the address and currency checks run. The API never returns `InvalidAmount` and `PaymentTypeNotAvailable` together with an address, currency or customer error.

| Code | Reason |
| --- | --- |
| `InvalidField` | `REDIRECT_ALLOWED_HOSTS` is set and a link does not meet it, see [Redirect links](#redirect-links). Returned before the cart is read. |
| `InvalidBillingAddress`, `InvalidShippingAddress` | The cart has no billing or shipping address. |
| `AddressesUnmatched` | Billing and shipping address differ (`additionalStreetInfo` included, see [Get Payment Method](./GetPaymentMethod.md)), or the country is not `DE`. |
| `InvalidAddress` | The billing address is not complete or not valid: `firstName`, `lastName`, `streetName` or `city` is blank, or `postalCode` does not have 5 digits. The API reports this only if both addresses exist, in addition to the codes above. |
| `InvalidCurrency` | The cart currency is not `EUR`. |
| `CorporateCustomerNotAllowed` | Only for `BILL_PAYMENT`: the cart has a Business Unit or a company in the billing or shipping address. |
| `InvalidAmount` | The cart total is outside the limits of the selected payment type, which is enabled. The message has the effective limits. See [Merchant amount limits](./GetPaymentMethod.md#merchant-amount-limits). |
| `PaymentTypeNotAvailable` | The selected payment type is disabled or not activated for the webshop. A disabled type never returns `InvalidAmount`. |
| `EasyCreditUnavailable` | `503`: the connector has no fresh easyCredit webshop configuration. This applies to both payment types. See [Webshop configuration](./GetPaymentMethod.md#webshop-configuration). |
| `InstallmentPaymentExcludedItems` | `INSTALLMENT_PAYMENT` was selected, but the cart has a voucher or another excluded item. See [Excluded cart items](./GetPaymentMethod.md#excluded-cart-items). |
| `InstallmentPaymentCheckFailed` | `503`: `INSTALLMENT_PAYMENT` was selected, but the connector could not load the excluded product types from commercetools. It could not check the cart items. Check the `view_product_types` scope and the processor logs. |
| `BillPaymentExcludedItems` | `BILL_PAYMENT` was selected, but the cart has a voucher or another excluded item. See [Excluded cart items](./GetPaymentMethod.md#excluded-cart-items). |
| `BillPaymentCheckFailed` | `503`: `BILL_PAYMENT` was selected, but the connector could not load the excluded product types from commercetools. It could not check the cart items. Check the `view_product_types` scope and the processor logs. |
| `PaymentInProgress` | An earlier easyCredit payment on the cart is `Pending` or `Success`, or is `Initial` and authorized at easyCredit, or the connector could not check it at easyCredit. The connector creates no new payment. See [Switching in the shop checkout](#switching-in-the-shop-checkout). The message offers to cancel or wait. This does not fit every case. For a `Success` attempt, the payment is already authorized: create the order from it (the cancel webhook refuses it). For an `Initial` attempt that easyCredit reports as `AUTHORIZED`, call [Authorize Payment](./AuthorizePayment.md). For a `Pending` attempt, wait. The [cancel webhook](./CancelPayment.md) refuses it until easyCredit declines it or it expires. If it stays `Pending`, see [Settle a stuck Pending payment](./CancelPayment.md#settle-a-stuck-pending-payment). |
| `TransactionNotSuccess` | easyCredit answered the new transaction with a negative decision. The message is the `decisionOutcomeText`. The CT transaction is `Failure`. |

**`504` from this call:** another payment API extension in the commercetools project can cause it. An API extension on payments without a `condition` also runs for easyCredit payments. If that extension is slow, commercetools stops the request. Make sure that each payment API extension has a `condition` for its own `paymentInterface`.

The API returns easyCredit errors (for example `5xx`) with the upstream HTTP status. The code is the title that easyCredit sent. The connector cleans up the cart as described in [Cart freeze](#cart-freeze).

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
                "webShopId": "<WEBSHOP_ID>"
            }
        }
    ]
}
```
