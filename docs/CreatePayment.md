# Create Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
  * [Workflow](#workflow)
  * [Stored payment method](#stored-payment-method)
  * [Payment type availability](#payment-type-availability)
  * [Redirect links](#redirect-links)
  * [Transaction custom fields](#transaction-custom-fields)
  * [Payment in progress](#payment-in-progress)
  * [Cleanup after a failure](#cleanup-after-a-failure)
  * [Timeout of a payment API extension](#timeout-of-a-payment-api-extension)
  * [Cart freeze](#cart-freeze)
  * [Switching in the shop checkout](#switching-in-the-shop-checkout)
  * [Switching on the easyCredit page](#switching-on-the-easycredit-page)
* [Test notes](#test-notes)

## Overview

This call starts an easyCredit payment for a cart. The connector creates a commercetools payment with an `Authorization` transaction in the state `Initial` and attaches the payment to the cart. The connector also creates the easyCredit transaction. The response has the `paymentId` and the `redirectUrl` of the easyCredit payment page. The shop then sends the shopper to `redirectUrl`, for example in the `onSuccess` function of the checkout component.

For an express checkout from the product page or the cart, without addresses, see [Create Express Payment](./CreateExpressPayment.md).

| Property | Value |
| --- | --- |
| Method and path | `POST /payments` |
| Authentication | Session (`X-Session-Id`) |
| Caller | Checkout component in the browser, when the shopper submits the easyCredit payment method |
| Success | `201 Created` |

## Request

```http
POST https://<processor-url>/payments
X-Session-Id: <session_id>
Content-Type: application/json
```

To get the `X-Session-Id`, see the [commercetools Sessions API documentation](https://docs.commercetools.com/checkout/installing-checkout#create-checkout-sessions).

| Field | Rule |
| --- | --- |
| `cartId` | Required. The ID of a cart in commercetools. The cart total must be within the limits of the selected payment type. The billing and shipping addresses must be identical, complete and in Germany. For all rules, see [Payment type availability](#payment-type-availability). |
| `paymentType` | Optional. `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT` for pay by invoice. If you do not send it and `INSTALLMENT_PAYMENT_ENABLED=0`, the call returns `400 PaymentTypeNotAvailable`. The checkout component sends the payment type that it was built with. |
| `redirectLinks.urlSuccess` | Required. easyCredit sends the shopper to this URL after the shopper confirms the payment. See [Redirect links](#redirect-links). |
| `redirectLinks.urlCancellation` | Required. The connector sends the shopper to this URL if the shopper cancels on the easyCredit page. |
| `redirectLinks.urlDenial` | Required. The connector sends the shopper to this URL if easyCredit declines the payment. |
| `customerRelationship.customerStatus` | Required. `NEW_CUSTOMER`, `EXISTING_CUSTOMER` or `PREMIUM_CUSTOMER`. Your shop decides which value applies. |
| `customerRelationship.numberOfOrders` | Required. The number of earlier orders of the shopper. Send `0` for a guest. |
| `customerRelationship.customerSince` | Optional. The date when the shopper created the account, in the format `yyyy-MM-dd`. Send it for a logged-in shopper. |
| `customerRelationship.orderDoneWithLogin` | Optional. `true` if the shopper is logged in. |
| `customerRelationship.negativePaymentInformation` | Optional. `NO_PAYMENT_DISRUPTION`, `PAYMENT_DELAY`, `PAYMENT_NOT_DONE` or `NO_INFORMATION`. |
| `customerRelationship.riskyItemsInShoppingCart` | Optional. `true` if the cart contains items that easyCredit treats as risky. |
| `customerRelationship.logisticsServiceProvider` | Optional. The name of the shipping carrier. |

The connector sends `customerRelationship` to easyCredit without a check or a change.

```json
{
  "cartId": "<cartId>",
  "paymentType": "INSTALLMENT_PAYMENT",
  "redirectLinks": {
    "urlSuccess": "https://shop.example.com/success",
    "urlCancellation": "https://shop.example.com/cancellation",
    "urlDenial": "https://shop.example.com/denial"
  },
  "customerRelationship": {
    "customerStatus": "EXISTING_CUSTOMER",
    "customerSince": "2024-03-18",
    "orderDoneWithLogin": true,
    "numberOfOrders": 2
  }
}
```

<a id="success-response"></a>
## Response

Status: `201 Created`.

| Field | Meaning |
| --- | --- |
| `technicalTransactionId` | The easyCredit `technicalTransactionId`. The connector also stores it in the custom field `easyCreditTechnicalTransactionId` of the `Authorization` transaction. |
| `paymentId` | The ID of the new commercetools payment. |
| `redirectUrl` | The easyCredit payment page. Send the shopper to this URL. |
| `transactionInformation.status` | The easyCredit status of the new transaction, for example `OPEN`. |
| `transactionInformation.decision.decisionOutcome` | The decision that easyCredit sent for the new transaction. A `NEGATIVE` decision returns `400 TransactionNotSuccess`, not `201`. |
| `transactionInformation.decision.decisionOutcomeText` | The text of the decision, or `null`. |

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

<a id="error-response-400"></a>
## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400`, `503` | The cart and availability codes, for example `InvalidAmount`, `PaymentTypeNotAvailable` or `AddressesUnmatched` | The cart or the selected payment type fails a check. The codes and their order are the same as in [Get Payment Method](./GetPaymentMethod.md#error-responses). The `InvalidField` row of that table is for the query parameter and does not apply here. | No new payment. See [Cleanup after a failure](#cleanup-after-a-failure). | See [Get Payment Method](./GetPaymentMethod.md#error-responses). |
| `400` | `InvalidField` | `REDIRECT_ALLOWED_HOSTS` is set, and a link does not meet the rules in [Redirect links](#redirect-links). | No change. | Do not retry. Fix the link. |
| `400` | `RequiredField` | A required body field is missing. The response names the field. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidJsonInput` | A body value is not in its list, for example an unknown `paymentType`, or the connector cannot convert it to the right type. | No change. | Do not retry. Fix the request. |
| `400` | `PaymentInProgress` | The cart holds an earlier easyCredit attempt that the connector cannot discard. | No new payment. The earlier attempt and the cart do not change. | See [Payment in progress](#payment-in-progress). |
| `400` | `TransactionNotSuccess` | easyCredit answered the new transaction with a negative decision. The message is the `decisionOutcomeText`. | The new payment stays on the cart. Its `Authorization` transaction is `Failure`. | Show the message. The shopper can select another payment method. |
| `404` | `CartNotFound` | No cart exists for `cartId`. | No change. | Do not retry. Send the ID of an existing cart. |
| `504` | `CommercetoolsError` | A payment API extension of another app in the commercetools project is too slow, see [Timeout of a payment API extension](#timeout-of-a-payment-api-extension). | No new payment. See [Cleanup after a failure](#cleanup-after-a-failure). | Give each payment API extension a `condition` for its own `paymentInterface`. |
| The status from easyCredit, for example `5xx` | `TransactionCreationFailed` | easyCredit refused or failed the create request. | No new payment. See [Cleanup after a failure](#cleanup-after-a-failure). | Show an error. The shopper can submit the payment method again. |
| commercetools status, for example `409` | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | commercetools refused a read or a write of the connector, for example `addPayment` while another request changed the cart. | The connector cleans up, see [Cleanup after a failure](#cleanup-after-a-failure). | Call again for a `409` or a `5xx`. Otherwise do not retry. |
| `401` | `invalid_token` | The session is missing, not valid or expired. | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |
| `500` | `General` | An unexpected error, for example a request without a body. | No new payment. See [Cleanup after a failure](#cleanup-after-a-failure). | See [Error responses](./ErrorResponses.md#rules-for-the-shop). |

## Side effects

- The connector creates a commercetools payment and attaches it to the cart. The payment has an `Authorization` transaction (`Initial`, or `Failure` for a negative decision). For the stored fields, see [Stored payment method](#stored-payment-method) and [Transaction custom fields](#transaction-custom-fields).
- The cart total can change when the connector attaches the payment. Then the connector sets the `amountPlanned` of the payment to the new total, see [Cart freeze](#cart-freeze).
- The connector discards stale easyCredit attempts on the cart. It sets their `Authorization` transactions to `Failure` and removes the payments from the cart, see [Switching in the shop checkout](#switching-in-the-shop-checkout).
- The cart of the session can hold the placeholder address of an abandoned express attempt. Then the connector ends that attempt. See [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt).
- The connector does not freeze the cart, see [Cart freeze](#cart-freeze).

## How it works

### Workflow

1. **Check the payment type:** The selected payment type can be off in the connector configuration (`INSTALLMENT_PAYMENT_ENABLED=0` or `BILL_PAYMENT_ENABLED=0`). Then the connector refuses the request before it reads the cart.
2. **Get the cart:** The connector gets the cart with the `cartId`. The cart of the session can hold the placeholder address of an abandoned express attempt. Then the connector first ends that attempt or returns `400 PaymentInProgress`, see [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt).
3. **Check the availability, then the cart:** The connector checks the selected payment type, see [Payment type availability](#payment-type-availability). Then the connector checks the addresses, the currency and the private person. The connector gets the cart again for this request. It therefore also checks items that the shopper added after the Get Payment Method call.
4. **Discard stale attempts:** The connector discards or refuses earlier easyCredit payments on the cart, see [Switching in the shop checkout](#switching-in-the-shop-checkout). The cart stays `Active`, see [Cart freeze](#cart-freeze).
5. **Create the CT payment:** The connector creates the payment from the cart and attaches it to the cart. `paymentMethodInfo` records the selected type, see [Stored payment method](#stored-payment-method).
6. **Create the easyCredit transaction:** The connector converts the CT data into easyCredit data, with the `paymentType`. Then it creates the easyCredit transaction. For `paymentSwitchPossible`, see [Switching on the easyCredit page](#switching-on-the-easycredit-page).
7. **Add the CT transaction:** The connector adds an `Authorization` transaction to the CT payment. Its `interactionId` is the easyCredit `transactionId`. The `technicalTransactionId` is in a custom field. The state is `Initial`. If easyCredit answers with a negative decision, the state is `Failure`, and the call returns `400 TransactionNotSuccess`.

### Stored payment method

The `paymentType` is only a selector. The connector validates it on the server and stores it on the CT payment:

| `paymentMethodInfo` field | Value |
| --- | --- |
| `paymentInterface` | `easycredit` (no change: payment lookup and validation use this field) |
| `method` | `easycredit` for installment, as in earlier versions, or `BILL_PAYMENT` |
| `name` | `{ "de": "easyCredit Ratenkauf" }` or `{ "de": "easyCredit Rechnung" }` |

The connector treats every `method` other than `BILL_PAYMENT` as `INSTALLMENT_PAYMENT`. Some order flows identify easyCredit payments with `method === 'easycredit'`. These flows continue to work for installment, but they do not find pay by invoice payments. Use `paymentInterface` to find all easyCredit payments.

### Payment type availability

For the selected payment type, the connector runs the same check as [Get Payment Method](./GetPaymentMethod.md#payment-type-availability), with the same error codes and the same order. If the check fails, the connector refuses the request before it changes a cart or a payment. For the limits, the caching and the retries, see [Webshop configuration](./GetPaymentMethod.md#webshop-configuration). The merchant can narrow the limits for each payment type, see [Merchant amount limits](./GetPaymentMethod.md#merchant-amount-limits).

The billing address must be complete for both payment types, see `InvalidAddress` in [Get Payment Method](./GetPaymentMethod.md#error-responses).

### Redirect links

easyCredit sends the browser of the shopper to `urlSuccess`. The cancel webhook of the connector sends the browser to `urlCancellation` and `urlDenial`. The connector signs the webhook link. The webhook therefore redirects only to the link of its payment, see [Cancel Payment](./CancelPayment.md). The request sets the links that a payment can carry.

The setting `REDIRECT_ALLOWED_HOSTS` controls the check of the links. For its format, see [Configure processor settings](../processor/README.md#configure-processor-settings).

- **With `REDIRECT_ALLOWED_HOSTS`:** each link of Create Payment and [Create Express Payment](./CreateExpressPayment.md) must be an absolute `http` or `https` URL on one of these hosts. The link must not contain a user name or password, whitespace, control characters or backslashes. If a link breaks these rules, the call returns `400 InvalidField` before the connector reads the cart. The connector stores and signs the link in its parsed form, for example `https://shop.example.com/` for `https://SHOP.example.com`.
- **Without `REDIRECT_ALLOWED_HOSTS`:** Create Payment sends the links to easyCredit as before, relative links included. Create Express Payment applies the same format checks, but not the host check. Anyone with a valid session can then create a payment whose cancel link sends the shopper to any site. For this reason, set `REDIRECT_ALLOWED_HOSTS` in production.

### Transaction custom fields

The `Authorization` transaction has custom fields of one shared custom type. Its key is `TRANSACTION_CUSTOM_TYPE_KEY` (default `easy-credit-technical-transaction-id`). The post-deploy script creates the type or adds missing field definitions:

| Field | Type | Content |
| --- | --- | --- |
| `easyCreditTechnicalTransactionId` | String | easyCredit `technicalTransactionId`. The connector sets it when it creates the transaction. |
| `easyCreditInterest` | Number | `decision.interest` from easyCredit, in EUR. Only for installment payments. |
| `easyCreditTotalValue` | Number | `decision.totalValue` from easyCredit, in EUR. Only for installment payments. |
| `easyCreditCartFrozen` | Boolean | `true` when [Authorize Payment](./AuthorizePayment.md#workflow) froze the cart for this attempt. A new attempt on the cart then releases that freeze, while a freeze of the shop stays. `false` while the connector unfreezes the cart. The connector removes the field after the cart is unfrozen. |
| `easyCreditAuthorizationSent` | Boolean | `true` immediately before Authorize Payment sends the authorization request. A parallel authorize call for the same payment then keeps the cart frozen. |
| `easyCreditAddressHash` | String | Regular payments only: a hash of the billing and shipping address that Create Payment sent to easyCredit. [Authorize Payment](./AuthorizePayment.md#workflow) refuses the cart if its addresses no longer match. |

The connector writes the interest fields when [Get Payment](./GetPayment.md), [Authorize Payment](./AuthorizePayment.md) or the easyCredit callback reads the easyCredit transaction. The connector writes them only if they differ from the stored values. This also covers a changed term on the easyCredit page without a type switch. A switch to pay by invoice removes them.

The interest fields are for information only. The cart has no interest line item. The cart total must equal the easyCredit `orderValue`, which excludes interest, and the authorization refuses any other total. The `Charge` transaction that [Capture Payment](./CapturePayment.md) adds copies only `easyCreditTechnicalTransactionId`. The interest fields stay on the `Authorization` transaction, which holds the credit terms that the shopper agreed to. To show the interest on the storefront, see [Get Payment](./GetPayment.md#showing-the-interest-on-the-storefront).

**Existing deployments** get the two interest field definitions from the post-deploy script of the 1.1.0 deployment. To check that this step succeeded, see the [upgrade notes](../CHANGELOG.md#details). Until the interest fields exist, their write fails. On every installment Get Payment or Authorize Payment call, the connector then logs a warning (`Failed to record the interest and total value on the transaction`) and an error (`Error in updatePayment`). Nothing else changes for the interest fields.

The three fields of 1.2.0 are required. Add them before the deploy, see [Details for 1.2.0](../CHANGELOG.md#details-for-120). Without them, these calls fail:

- Without `easyCreditAddressHash`, a regular Create Payment fails after easyCredit created its transaction. The connector removes the new payment from the cart and returns the commercetools error. Create Express Payment does not write this field.
- Without `easyCreditCartFrozen` or `easyCreditAuthorizationSent`, Authorize Payment fails before it sends the authorization request. The transaction stays `Initial`.

### Payment in progress

The connector returns `400 PaymentInProgress` if the cart holds an earlier easyCredit attempt that the connector must not discard. The connector creates no new payment and changes nothing. The message asks the shopper to cancel or to wait. This does not fit every case. Read the earlier easyCredit payment of the cart and select the action from its state:

| Earlier attempt | Shop action |
| --- | --- |
| CT transaction `Success` | The payment is already authorized. Create the order from this payment. The cancel webhook refuses this attempt. |
| CT transaction `Initial`, easyCredit status `AUTHORIZED` | Call [Authorize Payment](./AuthorizePayment.md). |
| CT transaction `Pending` | Wait. The [cancel webhook](./CancelPayment.md) refuses this attempt until easyCredit declines it or the attempt expires. If the attempt stays `Pending`, see [Settle a stuck Pending payment](./CancelPayment.md#settle-a-stuck-pending-payment). |
| CT transaction `Initial`, and the connector could not get the status from easyCredit | Call Create Payment again later. The connector then checks the earlier attempt again. |
| Express placeholder address on the cart | See [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt). |

For the rules that decide if an attempt is stale, see [Switching in the shop checkout](#switching-in-the-shop-checkout).

### Cleanup after a failure

- If a check before the first cart change fails (addresses, currency, payment type availability), the cart stays as it is.
- Until the connector writes the CT `Authorization` transaction, the CT payment is an orphan on the cart. If the easyCredit call fails, or the write of that transaction fails, the connector removes the payment from the cart.
- A negative decision writes a `Failure` transaction. The payment stays on the cart.
- The connector also removes what it added to the cart, for example the placeholder address and the shipping method of an express payment. See [Cart cleanup](./CancelPayment.md#cart-cleanup) and [Placeholder address](./CreateExpressPayment.md#placeholder-address).
- If the shop froze the cart, the connector unfreezes it in the same update.
- If this cleanup fails, the connector logs the failure (`Failed to restore the cart after a failed payment creation`) and returns the original error.

### Timeout of a payment API extension

Another payment API extension in the commercetools project can cause `504` from this call. An API extension on payments without a `condition` also runs for easyCredit payments. If that extension is slow, commercetools stops the request.

### Cart freeze

**No freeze at creation.** The connector does not freeze the cart when it creates the payment. The shopper can still change the cart, also after the shopper leaves the easyCredit page with the browser Back button. A cart that the shop froze before keeps its freeze and its strategy. If an authorization [ends the attempt](./AuthorizePayment.md#ends-the-attempt), the connector also unfreezes this cart.

**Freeze at authorization.** [Authorize Payment](./AuthorizePayment.md#workflow) freezes the cart and checks it again. For the freeze and for a cart that changed after the payment started, see that document.

**Freeze of an earlier attempt.** If the authorization request of an attempt failed, its cart stays frozen, because easyCredit can have received the request. A later Create Payment call discards the attempt if easyCredit did not authorize it, and releases the cart, see [Switching in the shop checkout](#switching-in-the-shop-checkout).

**Checks after a cart change.** Three steps can change the cart: the discard of stale attempts, the express defaults and the step that attaches the payment. commercetools recalculates an `Active` cart with every update. If the connector unfreezes a cart that the shop froze, commercetools can also reprice the cart. A shipping method also adds costs. A price or discount that changed since the last cart update therefore applies when the connector attaches the payment.

If a change alters the total, the currency or the line items, the connector checks the cart again:

- the limits
- the payment type availability
- the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items)

If this check fails, the connector starts no easyCredit transaction, see [Cleanup after a failure](#cleanup-after-a-failure). If the total changed when the connector attached the payment, the connector sets the `amountPlanned` of the payment to the new total. The payment amount then matches the `Authorization` transaction and the refund limit.

### Switching in the shop checkout

If the shopper changes the payment method in the shop checkout, the shop calls this endpoint again for the same cart. The cart can still hold the earlier easyCredit payment. The connector does not use that payment again. The connector discards the earlier payment and creates a new one. The connector does this after the cart check succeeds, so a refused request leaves the cart as it is.

The connector examines each payment of the cart whose `paymentMethodInfo.paymentInterface` is `easycredit` (not case-sensitive). First, the connector only reads. If one earlier payment cannot be discarded, the call returns `400 PaymentInProgress` and changes nothing:

| Earlier payment | Result |
| --- | --- |
| No `Authorization` transaction, or the transaction is `Failure` | Ignored. The payment stays on the cart. |
| Transaction `Pending` or `Success` | `400 PaymentInProgress`. |
| Transaction `Initial` and easyCredit (5 second limit) reports `AUTHORIZED` | `400 PaymentInProgress`. |
| Transaction `Initial` and easyCredit answers `404` or `410` (the transaction is gone, for example because a newer one invalidated it) or `400 CONSTRAINT_VIOLATION` on `decision` (expired), or any status other than `AUTHORIZED` (for example `OPEN`, `PREAUTHORIZED`, `DECLINED`, `EXPIRED`) | Stale. The connector discards it. |
| Transaction `Initial` and the easyCredit lookup fails for any other reason (network error, timeout, `5xx`) | `400 PaymentInProgress`. |

easyCredit expires a transaction about 30 minutes after the last activity of the shopper or a `PATCH` of the shop (observed in the easyCredit sandbox, see [Test notes](#test-notes)). easyCredit does not document the expiry. After the expiry, easyCredit answers the lookup with `400 CONSTRAINT_VIOLATION` on `decision` instead of the status `EXPIRED`.

If at least one payment is stale, the connector discards the stale payments:

- The connector sets the CT transaction of each stale payment to `Failure`, but only if the transaction is still `Initial`. A transaction that is already `Failure` counts as discarded. This occurs, for example, when the cancel webhook ran in between.
- If a transaction is no longer `Initial`, the call returns `400 PaymentInProgress`. For example, an authorize call wrote `Pending` in the meantime. The connector does not fail or remove that payment. The stale payments that the connector already set to `Failure` stay on the cart. A new call ignores them.
- In rare cases, easyCredit can still authorize a payment that the connector discarded, see [Authorize Payment](./AuthorizePayment.md#workflow).
- One cart update then removes all stale payments. If the cart is frozen, the same update first unfreezes the cart. If the shop froze the cart, the same update then freezes it again with its previous strategy. If a discarded attempt froze the cart, the cart stays unfrozen.
- The connector then creates the new payment as described in the [workflow](#workflow). This includes the new check if the unfreeze repriced the cart, see [Cart freeze](#cart-freeze).

The connector cannot see other payment methods. For a switch to a payment method that is not easyCredit, see [Cancel Payment](./CancelPayment.md#switching-to-another-payment-method).

### Switching on the easyCredit page

When both payment types are on (`BILL_PAYMENT_ENABLED=1` and `INSTALLMENT_PAYMENT_ENABLED` not `0`), each `POST /transaction` to easyCredit has `paymentSwitchPossible: true`. If easyCredit offers a switch between installment and pay by invoice on its page, the connector supports the switch. With `BILL_PAYMENT_ENABLED=0` or `INSTALLMENT_PAYMENT_ENABLED=0`, the flag is `false`. easyCredit then offers no switch, so a shopper cannot switch to a payment type that is off. With `BILL_PAYMENT_ENABLED=0`, installment payments behave as in earlier versions.

The easyCredit API has the transaction field `paymentSwitchPossible` and the endpoint `switchPaymentMethod`, see the [easyCredit API definition](https://ratenkauf.easycredit.de/api/payment/v3/openapi). In our tests, the easyCredit sandbox page did not offer a switch. A switch from installment to pay by invoice was tested with `switchPaymentMethod`, see [Test notes](#test-notes). A switch from pay by invoice to installment and a switch on the page itself are not tested. When your deployment gets its first switch on the page, check that the CT payment shows the final type.

A redirect does not tell the connector about a switch, because `urlSuccess` goes directly to the shop. The connector gets the final payment type from easyCredit in these cases:

- The shop calls [Get Payment](./GetPayment.md) or [Authorize Payment](./AuthorizePayment.md).
- The easyCredit callback arrives.

The connector checks the final type again for the cart before the authorization, see [Authorize Payment](./AuthorizePayment.md#sync-the-final-payment-type). After the credit check, a shopper who gets a switch offer can select pay by invoice, even if the cart fails one of its rules. The connector then refuses the authorization.

## Test notes

- 2026-10-26: the easyCredit sandbox page did not offer a switch between the payment types. Checked pages: financing terms, data entry, decision pages, plan editor, info FAQ.
- 2026-11-12: the sandbox page again offered no switch, although the easyCredit API reported `paymentSwitchPossible` `true` for the invoice transaction. No page of the flow offered a switch, the last page included, and `paymentType` stayed `BILL_PAYMENT`.
- 2026-11-15: easyCredit expired a sandbox transaction about 30 minutes after the last activity of the shopper or a `PATCH` of the shop.
- 2026-11-25: a sandbox test switched a `PREAUTHORIZED` installment transaction to pay by invoice with `switchPaymentMethod`. easyCredit then reset the decision, and the decision was made again on the easyCredit page. The connector wrote `BILL_PAYMENT` to the CT payment and authorized it. With a cart total outside the pay by invoice limits, the connector failed the transaction and unfroze the cart.
