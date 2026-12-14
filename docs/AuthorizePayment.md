# Authorize Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [Sync the final payment type](#sync-the-final-payment-type)
* [Express payments](#express-payments)
* [Timeout handling](#timeout-handling)
* [Test notes](#test-notes)

## Overview

This endpoint authorizes an easyCredit payment of the type `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. The shop calls it when the shopper places the order, after the shopper completed the easyCredit page. By default, the call returns `204` after the connector sends the authorization request to easyCredit. The commercetools transaction is then `Pending`, and the [easyCredit callback](#easycredit-callback) later sets it to `Success`. Earlier versions also do this.

With `"waitForAuthorization": true` in the body, the call waits for up to 30 seconds until easyCredit reports the transaction as `AUTHORIZED`. A `204` then means that the commercetools transaction is `Success`. **In this mode, create the order only after a `204`.** The call is idempotent.

For the steps before and after this call in a BFF, see [Authorize and create the order](./CommercetoolsFrontendIntegration.md#authorize-and-create-the-order).

| Item | Value |
| --- | --- |
| Method and path | `POST /payments/{paymentId}/authorize` |
| Authentication | Access token (`Authorization: Bearer`) with any scope. The endpoint does not accept `X-Session-Id`. |
| Caller | BFF |
| Success | `204 No Content` |

### Conditions

1. You give a valid `paymentId`. It belongs to an easyCredit payment (`paymentMethodInfo.paymentInterface` is `easycredit`).
2. The payment has an `Authorization` transaction with an `interactionId`.
3. The easyCredit transaction is `PREAUTHORIZED` (the shopper completed the easyCredit page) or already `AUTHORIZED`.
4. The request has a commercetools access token. The connector accepts any active token that has at least one scope.
<br />

## Request

```http
POST https://<processor-url>/payments/{paymentId}/authorize
Authorization: Bearer <access_token>
Content-Type: application/json
```

To get the access token, see the [commercetools authorization documentation](https://docs.commercetools.com/api/authorization).

| Field | Rule |
| --- | --- |
| `waitForAuthorization` | Optional boolean. The default is `false`. If `true`, the call waits for up to 30 seconds for the authorization, see [Response](#response). |

The body is required. Send at least `{}`. If the request has no body, the processor returns `500 General` with the header `Content-Type: application/json`, and `400 InvalidJsonInput` without this header.

```json
{
  "waitForAuthorization": true
}
```
<br />

## Response

The call returns `204 No Content` without a body.

| Mode | Meaning of `204` |
| --- | --- |
| Without `waitForAuthorization` | The connector sent the authorization request, and the commercetools transaction is `Pending`. Or the payment was already authorized (`Success`). |
| With `waitForAuthorization: true` | The payment is authorized, and the commercetools transaction is `Success`. This is also true if the payment was already authorized before. |
<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

After an error, do not create the order. The column "After the call" uses the terms [ends the attempt](#ends-the-attempt) and [keeps the attempt](#keeps-the-attempt). "No change" means that the connector changes neither the commercetools transaction nor the cart.

The column "Shop action" is for a regular payment. For an express payment, see [Shop action for express payments](#shop-action-for-express-payments).

<a id="open-transaction-after-an-error"></a>**Open transaction after an error.** Some errors leave an open transaction, for example after a parallel call or after a retry with an unknown result. easyCredit can then still authorize the payment. Thus, after each error, read the payment again. The transaction is open if its `Authorization` transaction is `Pending` or `Success`, or `Initial` with the custom field `easyCreditAuthorizationSent` `true`. For an open transaction, do not offer a different payment method. Call authorize again, or let the order recovery job complete or cancel the payment. The shop actions in the table apply only to a transaction that is not open.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidJsonInput` | The body is not a JSON object, or `waitForAuthorization` cannot be read as a boolean. The connector accepts `"true"` and `1` as `true`. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment. | No change. | Do not retry. Fix the request. |
| `400` | `PaymentTransactionMissing` | The payment has no `Authorization` transaction with an `interactionId`. | No change. | Do not retry. Fix the request. |
| `404` | `PaymentNotFound` | No payment exists for `paymentId`. | No change. | Do not retry. Fix the request. |
| `404` | `CartNotFound` | No cart holds the payment, for example because the shop removed the payment from the cart or deleted the cart. | No change. | Show an error with your own text. |
| `400` | `TransactionNotPreauthorized` | The commercetools transaction is `Failure`. Or the easyCredit status is not `PREAUTHORIZED`, `AUTHORIZED`, `DECLINED` or `EXPIRED`. | No change. | Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| `400` | `TransactionNotPreauthorized` | The easyCredit status is `DECLINED` or `EXPIRED`. | Ends the attempt. | Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| `400` | `TransactionNotPreauthorized` | Another call, for example [Cancel Payment](./CancelPayment.md), changed the commercetools transaction from `Initial` before the authorization request. | The state that the other call set. If this state is `Failure`, the connector releases the cart that it froze for this attempt. | Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| `400` | `TransactionNotAuthorized` | Another process set the commercetools transaction to `Failure` after the connector sent the authorization request. See [Parallel and repeated calls](#parallel-and-repeated-calls). | `Failure`, set by the other process. The connector does not change the cart. easyCredit can still authorize. | Show an error. Do not offer a new easyCredit payment. Send an alert for a manual check in the easyCredit merchant portal. Monitor the logs, see [Authorized after a failure](#authorized-after-a-failure). |
| `400` | `AmountMismatch` | Before the authorization request: the cart changed after the easyCredit page. See [Amount check](#amount-check). | Ends the attempt. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). Monitor the logs, see [Authorized after a failure](#authorized-after-a-failure). |
| `400` | `AmountMismatch` | After easyCredit reported `AUTHORIZED`: see [Amount check after authorization](#amount-check-after-authorization). | Ends the attempt. easyCredit keeps its authorization. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). Monitor the logs, see [Authorized after a failure](#authorized-after-a-failure). |
| `400` | `AddressChangedAfterApproval` | Regular payment only: the billing or shipping address of the cart changed after Create Payment. See [Address check](#address-check). | Ends the attempt. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `400` | `InvalidAmount`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems`, `CorporateCustomerNotAllowed`, `AddressesUnmatched`, `InvalidBillingAddress`, `InvalidShippingAddress`, `InvalidAddress`, `InvalidCurrency` | The cart does not fit the final payment type. For each code, see [Get Payment Method](./GetPaymentMethod.md#error-responses). For the rules, see [Cart rules](#cart-rules). | Ends the attempt if every code of the response is in this row. Otherwise keeps the attempt. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `400` | `PaymentTypeNotAvailable` | The final payment type is off in the connector configuration, or the easyCredit webshop configuration does not offer it. See [Validation of the final type](#validation-of-the-final-type). | Ends the attempt after a switch on the easyCredit page to a type that is off in the connector configuration. Otherwise keeps the attempt. | Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| `400` | `ExpressAddressMissing` | Express payment only: the cart still holds the placeholder address, because the shop did not call Express Return. | Keeps the attempt. | Call [Express Return](./ExpressReturn.md). Then call authorize again. |
| `400` | `TransactionExpired` | Express payment only: easyCredit no longer finds the transaction. See [Workflow](#workflow), step 3. | Ends the attempt. | Remove the checkout lock. Send the shopper to the cart to start again. |
| `400` | `ExpressAddressMismatch` | Express payment only: the cart address differs from the address that the shopper entered on the easyCredit page. See [Express payments](#express-payments). | Ends the attempt. | Remove the checkout lock. Send the shopper to the cart to start again. |
| `400` | `AmountIncreaseNotPossible` | Express payment only: the cart total is now higher than the easyCredit order value. easyCredit accepts no higher amount, see [Shipping costs and amount sync](./ExpressReturn.md#shipping-costs-and-amount-sync). | Ends the attempt. | Remove the checkout lock. Send the shopper to the cart to start again. |
| `400` | `DecisionNotPositive` | Express payment only: the easyCredit decision is not `POSITIVE`, for example after an update to a changed cart total. | Ends the attempt. | Remove the checkout lock. Send the shopper to the cart to start again. |
| easyCredit `4xx` other than `408`, `409` and `429` | `TransactionUpdateFailed` | Express payment only: easyCredit rejected the update to a changed cart total. | Ends the attempt. | Remove the checkout lock. Send the shopper to the cart to start again. |
| `408`, `409`, `429` | `TransactionUpdateFailed` | Express payment only: easyCredit refused the update to a changed cart total for now. | Keeps the attempt. The commercetools transaction stays `Initial`. | Call again. |
| `502` | `TransactionUpdateFailed` | Express payment only: the update to a changed cart total failed on the network. Or easyCredit answered with a `5xx` or with a body that the connector cannot read. | Keeps the attempt. The commercetools transaction stays `Initial`. | Call again. |
| `502` | `PaymentTypeUnknown` | easyCredit sent no payment type, or an unknown one, for a `BILL_PAYMENT` payment. See [easyCredit sends no payment type](#easycredit-sends-no-payment-type). | No change. | Do not call again. Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed` | The connector could not load the excluded product types of the final payment type from commercetools. | Keeps the attempt. | Call again later. |
| `503` | `EasyCreditUnavailable` | The easyCredit webshop configuration is not available, see [Webshop configuration](./GetPaymentMethod.md#webshop-configuration). | Keeps the attempt. | Call again after `Retry-After` seconds. |
| `504` | `AuthorizationTimeout` | With `waitForAuthorization: true`, easyCredit reported no final status within 30 seconds after the authorization request. See [Timeout handling](#timeout-handling). | The commercetools transaction stays `Pending`. The cart stays frozen. | Call again. |
| `504` | `AuthorizationTimeout` | The call sent no authorization request: the 30 second budget ended before it, or another call for the same payment ran at the same time. See [Timeout handling](#timeout-handling). | Keeps the attempt. If the commercetools transaction was already `Pending`, no change. | Call again. |
| `502`, `504` | `AuthorizationFailed` | The authorization request failed on the network (`502`), or the 30 second budget stopped it (`504`). Or easyCredit answered with a `2xx` other than `202` (`502`). | The commercetools transaction stays `Initial`. The cart stays frozen, because easyCredit can have received the request. | Call again. |
| easyCredit `5xx` | `TransactionLookupFailed` for the status lookup, `AuthorizationFailed` for the authorization request | easyCredit answered the status lookup (step 3) or the authorization request (step 5) with a server error. | The commercetools transaction does not change. The cart stays frozen if the connector sent the authorization request. | Call again. |
| easyCredit `4xx` | `TransactionLookupFailed` for a status lookup, `AuthorizationFailed` for the authorization request | easyCredit refused the status lookup (steps 3 and 7) or the authorization request (step 5). For an express payment, see also `TransactionExpired`. | The commercetools transaction does not change. The cart stays frozen if the connector sent the authorization request. | Show an error with your own text. Let the shopper select a different payment method, see [Open transaction after an error](#open-transaction-after-an-error). |
| commercetools status | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | commercetools refused a read or a write of the connector, for example with `409` and `ConcurrentModification`. | Usually no change. | Call again for a `409` or a `5xx`. Otherwise show an error with your own text. |
| `500` | `General` | The connector got an error that it does not expect, for example a network error. See [Rules for the shop](./ErrorResponses.md#rules-for-the-shop). | Unknown. The commercetools transaction can be `Initial` or `Pending`. | Call again. |
| `401` | `invalid_token` | See [Authentication errors](./ErrorResponses.md#authentication-errors). This endpoint does not check scopes, so it never returns `insufficient_scope`. A `401` or `403` with the code `TransactionLookupFailed` or `AuthorizationFailed` comes from easyCredit, see the row easyCredit `4xx`. | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |

<a id="shop-action-for-express-payments"></a>**Shop action for express payments.** For an express payment, these actions apply instead of the column "Shop action":

- `ExpressAddressMissing` and `TransactionNotAuthorized`: as in the table.
- `408`, `409`, `429` and every `5xx` except `502 PaymentTypeUnknown`: call again.
- Every other `4xx` (for example `TransactionExpired`, `ExpressAddressMismatch`, `AmountIncreaseNotPossible` and `DecisionNotPositive`), and `502 PaymentTypeUnknown`: remove the checkout lock. Send the shopper to the cart to start again.

The rule [Open transaction after an error](#open-transaction-after-an-error) applies to express payments too.

For the log message `EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS`, see [Authorized after a failure](#authorized-after-a-failure).

Example for a timeout:

```json
{
    "message": "Die Autorisierung bei easyCredit ist noch nicht abgeschlossen. Bitte spaeter erneut versuchen.",
    "statusCode": 504,
    "errors": [
        {
            "code": "AuthorizationTimeout",
            "message": "Die Autorisierung bei easyCredit ist noch nicht abgeschlossen. Bitte spaeter erneut versuchen."
        }
    ]
}
```
<br />

## Side effects

- The first call for an `Initial` transaction freezes an `Active` cart, see [Cart freeze](#cart-freeze). Immediately before the authorization request, the connector sets the transaction custom field `easyCreditAuthorizationSent` (see [Transaction custom fields](./CreatePayment.md#transaction-custom-fields)). After the request, the connector sets the commercetools transaction to `Pending`.
- After easyCredit reports `AUTHORIZED`, the connector sets the commercetools transaction to `Success`. The cart stays frozen for the order.
- The connector writes the final payment type to `paymentMethodInfo` and the interest to the transaction custom fields, see [Sync the final payment type](#sync-the-final-payment-type).
- For an express payment, the connector can update the easyCredit order value and replace the `Authorization` transaction, see [Express payments](#express-payments).

A failed call ends the attempt or keeps the attempt:

- <a id="ends-the-attempt"></a>**Ends the attempt**: the connector sets the commercetools transaction to `Failure` and releases the cart. To release the cart, the connector unfreezes a `Frozen` cart (for the express placeholder, see [Express payments](#express-payments)). If another easyCredit payment of the cart is `Initial`, `Pending` or `Success`, the connector does not release the cart. The shopper must start the easyCredit payment again.
- <a id="keeps-the-attempt"></a>**Keeps the attempt**: the commercetools transaction stays `Initial`, and a repeated call can succeed. If the error comes from step 5 of the [Workflow](#workflow), the connector unfreezes the cart that it froze for this attempt. This includes a freeze from an earlier call. The shopper can then change the cart again.

  While the attempt is kept, the connector does not unfreeze a freeze of the shop. The connector keeps its freeze after it sent the authorization request, and while another easyCredit payment of the cart is `Pending` or `Success`. Errors of steps 3 and 4 occur before the freeze and do not change the cart.
<br />

## How it works

### Workflow

1. **Read the payment**: the connector reads the payment and its `Authorization` transaction with `paymentId`.
   - The easyCredit `technicalTransactionId` is in the custom field `easyCreditTechnicalTransactionId` of that transaction.
2. **Check the commercetools transaction state**:
   - `Success`: the connector returns `204` without any further call (idempotent).
   - `Initial` or `Pending`: the connector continues.
   - `Failure`: the connector returns `400 TransactionNotPreauthorized`.
3. **Read the easyCredit status** (`GET` transaction):
   - `AUTHORIZED`: the connector records the final payment type (best effort).
   - Then it runs the [amount check after authorization](#amount-check-after-authorization), sets `Success` and returns `204`.
   - `DECLINED` or `EXPIRED`: the connector ends the attempt and returns `400 TransactionNotPreauthorized`.
   - `PREAUTHORIZED`: the connector continues.
   - Any other status: the connector returns `400 TransactionNotPreauthorized`. The connector writes nothing.
   - Express payment with an `Initial` transaction: easyCredit can answer `404`, `410`, or `400 CONSTRAINT_VIOLATION` on `decision`.
   - This occurs after the [expiry](./CreatePayment.md#switching-in-the-shop-checkout) of the easyCredit transaction. The connector then ends the attempt and returns `400 TransactionExpired`.
   - For other payments, the connector returns the easyCredit error.
4. **Sync the final payment type** (`PREAUTHORIZED` only): the shopper can switch the payment type on the easyCredit page.
   - The connector reads the final type from easyCredit and keeps `paymentMethodInfo` in sync with it.
   - This sync runs before the freeze. See [Sync the final payment type](#sync-the-final-payment-type).
5. **Send the authorization request** (only if the commercetools transaction is `Initial`). The connector does these steps in this sequence:
   1. The connector freezes the cart, see [Cart freeze](#cart-freeze).
   2. For an express payment, the connector does the checks of [Express payments](#express-payments).
   3. The connector does the [amount check](#amount-check).
   4. For a regular payment, the connector does the [address check](#address-check).
   5. The connector checks the [cart rules](#cart-rules) for the final payment type.
   6. The connector sends the authorization request. easyCredit answers `202`.
   7. The connector sets the commercetools transaction to `Pending`.

   If a check fails, the connector sends no authorization request. It ends or keeps the attempt, as the [error table](#error-responses) shows. If a concurrent call (for example [Cancel Payment](./CancelPayment.md)) changed the transaction from `Initial`, the connector returns `400 TransactionNotPreauthorized` and sends no request.

   The easyCredit answer `202` means only that easyCredit received the request. It does not mean that the transaction is authorized. The connector does not accept any other `2xx`. After the connector sent the request, the cart stays frozen, also if the request fails.

   A call can send a second authorization request, and another process can fail the attempt while the request is open. The connector then logs `EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED`. See [Parallel and repeated calls](#parallel-and-repeated-calls).
6. **Without `waitForAuthorization`**: the connector returns `204`.
   - The commercetools transaction stays `Pending` until the easyCredit callback sets it to `Success` or `Failure`.
7. **With `waitForAuthorization: true`**: the connector reads the easyCredit status every 2 seconds.
   - `AUTHORIZED`: the connector runs the [amount check after authorization](#amount-check-after-authorization), sets `Success` and returns `204`.
   - `DECLINED` or `EXPIRED`: the connector ends the attempt and returns `400 TransactionNotPreauthorized`.
   - A temporary failure (network error, abort, timeout, HTTP `5xx`, `408` or `429`): the connector logs it and reads again.
   - Any other `4xx` (for example `401`, `403`, `404`) is permanent. The connector returns it immediately with the easyCredit status.
   - After a permanent `4xx`, the commercetools transaction stays `Pending`.
   - Budget ended: the connector returns `504 AuthorizationTimeout`. The commercetools transaction **stays `Pending`**.

All easyCredit requests of one call share a 30 second budget that starts with the call. This is also true without `waitForAuthorization`. See [Timeout handling](#timeout-handling).

```mermaid
sequenceDiagram
    participant S as Storefront / order flow
    participant C as Connector
    participant CT as commercetools
    participant EC as easyCredit

    S->>C: POST /payments/{id}/authorize (Bearer token)
    C->>CT: get payment
    alt transaction Success
        C-->>S: 204 (no-op)
    else transaction Failure
        C-->>S: 400 TransactionNotPreauthorized
    else transaction Initial or Pending
        C->>EC: GET transaction
        alt AUTHORIZED
            C->>CT: record final payment type (best effort)
            C->>CT: check cart and amounts, set Success
            C-->>S: 204
        else DECLINED or EXPIRED
            C->>CT: set Failure, unfreeze cart
            C-->>S: 400 TransactionNotPreauthorized
        else PREAUTHORIZED
            C->>CT: sync final payment type (may fail the transaction)
            opt transaction Initial
                C->>CT: freeze cart, check amounts, addresses (regular), cart rules
                C->>EC: POST authorization (202 = received)
                C->>CT: set Pending
            end
            alt without waitForAuthorization
                Note over C,CT: transaction stays Pending, the callback sets Success
                C-->>S: 204
            else waitForAuthorization: true
                loop every 2 s, up to 30 s
                    C->>EC: GET transaction
                end
                alt AUTHORIZED
                    C->>CT: check cart and amounts, set Success
                    C-->>S: 204
                else DECLINED or EXPIRED
                    C->>CT: set Failure, unfreeze cart
                    C-->>S: 400 TransactionNotPreauthorized
                else not decided in 30 s
                    Note over C,CT: transaction stays Pending
                    C-->>S: 504 AuthorizationTimeout
                end
            end
        else other status
            C-->>S: 400 TransactionNotPreauthorized
        end
    end
```

### Cart freeze

The cart stays `Active` from Create Payment until step 5. Before the checks of step 5, the connector freezes an `Active` cart with the default strategy (`SoftFreeze`). The freeze keeps the line items as checked while the request is open. commercetools still accepts address updates on a frozen cart, see [Address check](#address-check).

A cart that is already `Frozen` keeps its freeze. commercetools refuses to freeze a cart without a shipping address. In this case, the connector checks the [cart rules](#cart-rules) and returns their error. If no rule fails, the connector returns the commercetools error.

### Amount check

Before the authorization request, the cart must be `Frozen`. The cart total, the commercetools transaction amount and the easyCredit `orderValue` must be identical in cents. Every line item must have the same SKU, quantity and unit price as a line item that easyCredit holds.

easyCredit holds the items of Create Payment, or for an express payment the items of the last update. The check therefore also finds a product that the shopper replaced with another product at the same price.

The connector ends the attempt and returns `400 AmountMismatch` in these cases. It sends no authorization request.

- The cart is not `Frozen`, for example because a concurrent call unfroze it.
- The cart total, the commercetools transaction amount and the easyCredit order value differ. For example, the shopper changed the cart after the easyCredit page.
- The line items differ from the line items that easyCredit holds.
- easyCredit sent no order value.

### Amount check after authorization

After easyCredit reports `AUTHORIZED`, the call without `waitForAuthorization` has already returned `204`. The shop can already have created the order from the cart or deleted the cart. The check therefore differs from the [amount check](#amount-check) before the authorization request:

- The cart can be `Frozen` or `Ordered`. The cart total, the commercetools transaction amount and the easyCredit `orderValue` must still be identical in cents.
- If no cart holds the payment anymore, the connector compares only the commercetools transaction amount and the easyCredit `orderValue`. The connector checked the transaction amount against the frozen cart before the request.
- An `Active` cart, different amounts or a missing easyCredit order value end the attempt with `400 AmountMismatch`.
- The connector returns any other error of the cart lookup. The commercetools transaction does not change.

In all these cases, easyCredit keeps its authorization, see [Authorized after a failure](#authorized-after-a-failure).

### Address check

For a regular payment (not express), the connector checks that the cart addresses are still the addresses that Create Payment sent to easyCredit. Create Payment stores a hash of them in the transaction field `easyCreditAddressHash` (see [Transaction custom fields](./CreatePayment.md#transaction-custom-fields)).

The connector does not compare with the address that easyCredit holds, because easyCredit can correct an address, for example the postal code. The hash covers the billing address and the shipping address. In Multiple shipping mode, it uses the first shipping address. The hash covers these fields:

- the street line (street and house number) and the additional address information
- the postal code, the city and the country
- the first name and the last name.

The hash ignores case, extra spaces and the split of street and house number.

If the cart differs, the connector ends the attempt and returns `400 AddressChangedAfterApproval`. It sends no authorization request, so easyCredit cannot authorize this attempt. The connector logs `The cart address changed after the easyCredit approval, the authorization was refused` with the changed side (`billing`, `shipping`), without values. The connector does not check a transaction without the hash. Such a transaction was created before the connector stored the hash.

An address change can also end the attempt at an earlier step with another code. If a new shipping address changes the cart total, the call returns `400 AmountMismatch`. If commercetools cannot freeze the cart because of its shipping address, the call returns the cart rules error, for example `400 InvalidShippingAddress`. The connector cannot protect the address after this check, because commercetools accepts address updates on a frozen cart. Thus, do not let the shopper change the billing or shipping address after Create Payment until the order exists. Create the order immediately after the `204`. Otherwise the order can have an address that easyCredit did not approve. See [Lock the address](./CommercetoolsFrontendIntegration.md#lock-the-address).

### Cart rules

The connector validates the cart again for the final payment type, for every type. It checks the limits, the payment type availability, the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items), the addresses (billing and shipping address match and are in Germany) and the currency. For a `BILL_PAYMENT`, the shopper must also be a private person. The cart stays editable until this call, for the shopper and for the shop. Items, addresses and the company can therefore have changed while the total stayed the same.

If a rule fails and a retry cannot change the result, the connector ends the attempt and returns the error. Examples are `400 AddressesUnmatched`, `400 InstallmentPaymentExcludedItems` and `400 CorporateCustomerNotAllowed`, see [Get Payment Method](./GetPaymentMethod.md#error-responses). For the list of these codes, see [Validation of the final type](#validation-of-the-final-type). Other validation errors keep the attempt. In both cases, the connector sends no authorization request.

### Parallel and repeated calls

For how the shop prevents overlapping calls, see [Authorize and create the order](./CommercetoolsFrontendIntegration.md#authorize-and-create-the-order). If calls overlap or repeat, these are the effects:

- A repeated call for a `Pending` transaction sends no second authorization request. The call continues with step 6 or step 7.
- If two calls overlap before the request, one call can return `504 AuthorizationTimeout` and send no request. The transaction stays `Initial`, so you can call again.
- A call after a failed authorization request finds the transaction still `Initial`. The call then sends the authorization request again.
- Two overlapping calls can both read the transaction as `Initial`, and each call sends the authorization request.

easyCredit answers a second authorization request with `202` or with a `4xx`. After `202`, the second call finds `Pending` and continues with step 6. After a `4xx`, the second call stops immediately and returns the easyCredit status and title. It does not write `Pending` and does not wait, also with `waitForAuthorization`. The first request can still authorize the payment. easyCredit authorized the transaction once in the sandbox, see [Test notes](#test-notes).

The connector sets the commercetools transaction to `Pending` only after it sent the request. A failed or lost request therefore leaves the transaction `Initial`. Between the request and the `Pending` write, there is a short window. The transaction is still `Initial`, although the request is sent.

In this window, another process can set the transaction to `Failure`. Examples are a concurrent [Create Payment](./CreatePayment.md#switching-in-the-shop-checkout) or payment type switch, the cancel webhook, or a very fast `DECLINED` callback. The connector then logs `EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED`, stops without polling and returns `400 TransactionNotAuthorized`. "Discarded" in the log text does not mean that a concurrent create or switch occurred. easyCredit can still authorize the attempt, see [Authorized after a failure](#authorized-after-a-failure).

### Authorized after a failure

easyCredit can authorize an attempt whose commercetools transaction is `Failure`. The connector then logs an error with the prefix `EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS` (payment ID, `technicalTransactionId`, reason). The connector logs this error whenever easyCredit reports `AUTHORIZED` but the commercetools transaction does not become `Success`:

- The amount check or the `Success` write fails at that point, for any reason. This can be a mismatch, or an error such as a failed cart lookup. The connector then logs the error once and returns it.
- The easyCredit callback arrives for a `Failure` transaction, and its status lookup (5 second limit) gets `AUTHORIZED`. The callback still answers `400 TransactionNotAuthorized`.

The connector does not void the authorization at easyCredit. Handle each case manually in the easyCredit merchant portal.

### easyCredit callback

easyCredit calls `GET /webhook/{paymentId}/authorize`. This is the `urlAuthorizationCallback` that the connector sets when it creates the transaction. The connector does not trust the callback itself. It gets the transaction status from easyCredit again.

| commercetools transaction | easyCredit status | Result |
| --- | --- | --- |
| `Success` | any | No-op, success response. |
| `Initial` or `Pending` | `AUTHORIZED` | [Amount check](#amount-check-after-authorization) (the connector accepts an `Ordered` or deleted cart), then `Success`. Then the connector records the final payment type (best effort, it only logs a failure). |
| `Initial` or `Pending` | `DECLINED`, `EXPIRED` | `Failure`, cart unfrozen, `400 TransactionNotAuthorized`. |
| `Initial` or `Pending` | any other | `400 TransactionNotAuthorized`. The connector writes nothing. |
| `Failure` | any | `400 TransactionNotAuthorized`. |

Callbacks and authorize calls can run at the same time. The connector therefore writes only these transitions: `Initial` to `Pending`, `Success` or `Failure`, and `Pending` to `Success` or `Failure`. It never overwrites a `Success` or `Failure` transaction. It returns a `Success` transaction as success without a cart check.

A successful callback answers with `200` and `{ "paymentId": "..." }`. The callback ignores a `redirectUrl` query parameter.

easyCredit calls the processor in two ways: this callback and the booking notification, see [Notification URL](./CommercetoolsFrontendIntegration.md#notification-url). The [cancel webhook](./CancelPayment.md) is different: the shop or the browser of the shopper calls it.
<br />

## Sync the final payment type

For the easyCredit API of the switch, see [Switching on the easyCredit page](./CreatePayment.md#switching-on-the-easycredit-page). For the sandbox results, see [Test notes](#test-notes).

The easyCredit transaction (`GET /transaction`) holds the final payment type in `transaction.paymentType`. The connector compares it with the type stored on the commercetools payment (`paymentMethodInfo.method`). `BILL_PAYMENT` is pay by invoice. Any other value, normally `easycredit`, is installment.

The table covers only this sync (step 4 of the [Workflow](#workflow)). The cart checks of step 5 run after this sync for every first call, also without a switch. The action depends on the easyCredit status and the commercetools transaction state:

| easyCredit status | commercetools transaction | Type switched | Action |
| --- | --- | --- | --- |
| `PREAUTHORIZED` | `Initial` | yes | Validate the cart for the final type. If the cart is valid, write `paymentMethodInfo.method` and `name` and record the interest. For a failure, see [below](#validation-of-the-final-type). |
| `PREAUTHORIZED` | `Initial` | no | No validation, no write of the method. The connector records the interest. |
| `PREAUTHORIZED` | `Pending` or `Success` | yes | Record only, no validation. The connector logs a failing write as a warning. |
| `AUTHORIZED` | not `Failure` | yes | Record only. The connector logs a failing write as a warning. On this endpoint and in the callback, the connector logs a failing sync of any kind. It never changes the outcome. [Get Payment](./GetPayment.md) is stricter, see below. |
| `OPEN`, `DECLINED`, `EXPIRED`, or any status with a `Failure` transaction | | | No-op. |

Where the sync runs:

- This endpoint: strict for `PREAUTHORIZED` (step 4, the connector returns errors). Best effort for `AUTHORIZED` before the amount check.
- [Get Payment](./GetPayment.md): the same rules, so the summary shows the final type. That call writes a switch. It is not best effort for `AUTHORIZED`. It does not return the write failures above. It returns other sync errors.
- [easyCredit callback](#easycredit-callback): only for `AUTHORIZED`, after the `Success` write, and best effort. A callback for a `PREAUTHORIZED` transaction does not sync.

If commercetools reports a version conflict (`409`) for the `paymentMethodInfo` write, the connector reads the payment again and writes once more. A failed interest write, `409` included, is only a logged warning.

### Validation of the final type

The connector checks the cart for the final type as described in [Payment type availability](./GetPaymentMethod.md#payment-type-availability):

- For `BILL_PAYMENT`, it checks `BILL_PAYMENT_ENABLED`, the webshop activation and limits, excluded items, private person and address match.
- For `INSTALLMENT_PAYMENT`, it checks `INSTALLMENT_PAYMENT_ENABLED`, the webshop activation and limits, excluded items, addresses and currency.

The result is one of these:

- **Deterministic failure**: the final type is off in the connector configuration (`INSTALLMENT_PAYMENT_ENABLED=0` or `BILL_PAYMENT_ENABLED` not `1`). Or every returned error is one of `InvalidAmount`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems`, `CorporateCustomerNotAllowed`, `AddressesUnmatched`, `InvalidBillingAddress`, `InvalidShippingAddress`, `InvalidAddress` or `InvalidCurrency`. The connector ends the attempt and returns the error (`400`). It writes nothing to `paymentMethodInfo`. If the connector cannot fail the transaction, it logs this and still returns the validation error.

  The connector computes `InvalidAmount` only from a fresh webshop configuration. Without one, the call returns `503 EasyCreditUnavailable`, see below.
- **Anything else**: all other errors. Examples are `PaymentTypeNotAvailable` from the webshop configuration, `503 InstallmentPaymentCheckFailed`, `503 BillPaymentCheckFailed` and `503 EasyCreditUnavailable`. Other examples are a `5xx`, a cart that the connector cannot read, or an error list that also has another code. The connector keeps the attempt and returns the error.

  This sync runs before the freeze, so the cart stays as it is. The same codes in the cart checks of step 5 also keep the attempt. An outage therefore cannot destroy a credit decision that the shopper already got. A retry runs the sync again.

  If the error continues, the shop can call the [cancel webhook](./CancelPayment.md). The transaction then becomes `Failure`. Alternatively, the shopper can select another payment method. A new create call then discards this attempt, see [Create Payment](./CreatePayment.md#switching-in-the-shop-checkout).

For an express payment whose cart still holds the placeholder address, the connector skips the address checks, as at [Create Express Payment](./CreateExpressPayment.md#differences-to-create-payment). The authorization then refuses the placeholder, see [Express payments](#express-payments).

### easyCredit sends no payment type

For the outcome, the connector treats a value other than `INSTALLMENT_PAYMENT` or `BILL_PAYMENT` like an absent type. The sync writes exactly one log line for each case:

- Unrecognised value (any stored type): one error with the raw value, no warning.
- Absent value, stored type installment: one warning.
- Absent value, stored type `BILL_PAYMENT`: one error.

Outcome for an absent and for an unrecognised value:

- Stored type installment: the connector keeps the stored type and still records the interest.
- Stored type `BILL_PAYMENT`, easyCredit status `PREAUTHORIZED` and commercetools transaction `Initial`: the sync must validate the cart. The connector fails closed with `502 PaymentTypeUnknown` and writes nothing.
- Stored type `BILL_PAYMENT` in every other case (`AUTHORIZED`, or `PREAUTHORIZED` with a `Pending` or `Success` transaction): nothing is about to be authorized. The connector keeps the stored type and still writes the log line. It records the interest for the stored type and returns no error. This is true on this endpoint, in the callback and in [Get Payment](./GetPayment.md).

A switch writes `method` `easycredit` for installment and `BILL_PAYMENT` for pay by invoice. If easyCredit also reports installment, the connector does not rewrite an installment payment. For the interest fields, see [Create Payment](./CreatePayment.md#transaction-custom-fields).
<br />

## Express payments

[Create Express Payment](./CreateExpressPayment.md) creates a payment (`easyCreditExpress: true`) without address checks. It creates the payment before the shopper enters an address on the easyCredit page. For this reason, step 5 of the [Workflow](#workflow) runs these checks in this sequence. The checks do not apply to other payments.

1. **Decision**: the easyCredit decision must still be `POSITIVE`.
   - An update that easyCredit applied without an answer (see step 4) can have changed the decision.
   - A retry then finds the totals in sync.
   - If the decision is no longer positive, the connector ends the attempt and returns `400 DecisionNotPositive`.
2. **Placeholder**: if the cart still holds the placeholder `{ "country": "DE" }`, the connector returns `400 ExpressAddressMissing`.
   - The connector keeps the attempt, so the shop can call [Express Return](./ExpressReturn.md) and authorize again.
   - This also stops a `urlSuccess` that leads to a page which authorizes without the express return.
3. **Address**: billing and shipping address of the cart must match the address from the easyCredit page.
   - The connector compares the street line, additional information, postal code, city, country and name.
   - The comparison ignores case and extra spaces.
   - easyCredit cannot change the address of a transaction. A mismatch therefore ends the attempt and returns `400 ExpressAddressMismatch`.
4. **Total**: the connector validates the cart for the final payment type, also when the totals match.
   - The validation includes the limits and the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items).
   - The shopper can have replaced items at the same total. A broken rule ends the attempt and returns the error.

   The cart total can differ from the easyCredit order value or from the commercetools transaction amount. Examples are another shipping method or a removed discount code after the return. In this case, the connector syncs both as [Express Return](./ExpressReturn.md#shipping-costs-and-amount-sync) does, with the same rules for a rejected or unanswered update. The amount check then runs against the updated transaction.

   There is one difference to Express Return. This call uses the 30 second budget for the update. If the update gets no answer within 10 seconds or within the rest of the budget, the connector returns `504 AuthorizationTimeout`. It keeps the attempt.
5. **Cart rules**: after the amount check, the connector checks the address of step 3 again.
   - It uses the cart that it read for the amount check, because the shop can have changed the address.
   - Then it checks the cart as in [Create Payment](./CreatePayment.md#payment-type-availability), with the addresses.
   - The connector checks the addresses also for `INSTALLMENT_PAYMENT`.
   - The connector handles a broken rule as described in [Cart rules](#cart-rules).

The address rules are the rules of Create Payment: billing and shipping address must both be set, complete, identical and in `DE`. Express Return sets both from the easyCredit data. A cart with only one of the two addresses fails at step 3 with `400 ExpressAddressMismatch`.

The connector can set the transaction to `Failure` while the cart still holds the placeholder (`DECLINED`, `EXPIRED`). In this case, the connector removes the placeholder together with the unfreeze, see [Create Express Payment](./CreateExpressPayment.md#placeholder-address). After the express return, the cart keeps the easyCredit address.
<br />

## Timeout handling

All easyCredit requests of one call share a 30 second budget that starts with the call. The connector returns `504 AuthorizationTimeout` in these cases:

| Case | Authorization request sent | After the call |
| --- | --- | --- |
| The first easyCredit status lookup (step 3) got no answer within the budget. | No | No change. |
| Express payment: the update to a changed cart total got no answer within 10 seconds or within the rest of the budget. Or the budget ended before the update. | No | Keeps the attempt. easyCredit can have applied the update. A repeated call reads it. |
| The budget ended after the checks of step 5, before the authorization request. | No | Keeps the attempt. |
| Another call for the same payment released the cart freeze at the same time. | No | Keeps the attempt. |
| With `waitForAuthorization: true`, easyCredit reported no final status within the budget. | Yes | The commercetools transaction stays `Pending`. The cart stays frozen. |

A timeout of the authorization request itself returns `504 AuthorizationFailed`, see [Error responses](#error-responses). The authorization can still complete at easyCredit later. A `504` from the connector and a `504` from an ingress or gateway in front of it mean the same: **do not create the order**.

To recover, do one of these:

- Call the endpoint again. If the transaction is `Pending`, the call sends no new authorization request. It continues to poll (with `waitForAuthorization: true`) or returns `204`. If the transaction is still `Initial`, the call sends the authorization request. With `waitForAuthorization: true`, it then polls.
- Wait for the easyCredit callback. If easyCredit authorizes the transaction, the callback sets it to `Success`, see [easyCredit callback](#easycredit-callback).

With `waitForAuthorization: true`, a single call can take up to 30 seconds. Give the client and any ingress or proxy in front of the connector a time limit of more than 30 seconds. A shorter time limit is possible only if you call again after it, as in the [recommended pattern](./CommercetoolsFrontendIntegration.md#authorize-and-create-the-order).
<br />

## Test notes

- Recorded by 2026-11-12: in the sandbox, easyCredit answered `404` (`CONSTRAINT_VIOLATION`) to a second authorization request about 1 s after the first request got `202`. easyCredit authorized the transaction once. The answer while easyCredit still processes the first request is not tested.
- 2026-10-26 and 2026-11-12: the sandbox page offered no switch of the payment type. On 2026-11-25, a switch from installment to pay by invoice was tested with the easyCredit API instead, see [Switching on the easyCredit page](./CreatePayment.md#switching-on-the-easycredit-page). The other direction is described from the code only.
