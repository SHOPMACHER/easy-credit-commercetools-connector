# Express Return

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [Shipping costs and amount sync](#shipping-costs-and-amount-sync)
* [Changes after the return](#changes-after-the-return)
* [Test notes](#test-notes)

## Overview

This call completes an express checkout that [Create Express Payment](./CreateExpressPayment.md) started. On the easyCredit payment page, the shopper entered name, email, phone and address. The connector copies these values to the cart and sets the shipping method. It also brings the easyCredit transaction to the new cart total. The call returns the same summary as [Get Payment](./GetPayment.md).

Call this endpoint from the page behind `urlSuccess`, then show the regular confirm page. Create the order as for a regular payment, see [Authorize and create the order](./CommercetoolsFrontendIntegration.md#authorize-and-create-the-order). Create the order only after the authorization succeeded, that is a `204` with `waitForAuthorization: true`. Without this setting, a `204` only means that the connector sent the request and the transaction is still `Pending`.

| | |
| --- | --- |
| Method and path | `POST /payments/express/{paymentId}/return` |
| Authentication | Session (`X-Session-Id`) of the cart that holds the payment |
| Caller | The BFF of the shop, from the confirm page behind `urlSuccess` |
| Success | `200 OK` |

<br />

## Request

```http
POST https://<processor-url>/payments/express/{paymentId}/return
X-Session-Id: <session_id>
```

| Parameter | Rule |
| --- | --- |
| `paymentId` (path) | Required. The `paymentId` from the response of Create Express Payment. |
| `X-Session-Id` (header) | Required. The [checkout session](./CommercetoolsFrontendIntegration.md#terms) of the cart that holds the payment. |

The request has no body. The connector also accepts an empty body with `Content-Type: application/json`.

The call succeeds only if these conditions are true:

- The payment is an easyCredit payment that Create Express Payment created, and the cart of the session holds it.
- The `Authorization` transaction of the payment is `Initial`.
- easyCredit reports the transaction as `PREAUTHORIZED` with the decision `POSITIVE`.

<br />

## Response

**Status:** `200 OK`. The body has the same fields as the response of [Get Payment](./GetPayment.md#response-format).

| Field | Meaning |
| --- | --- |
| `webShopId` | The easyCredit webshop ID from the connector configuration. |
| `amount` | The amount of the `Authorization` transaction in EUR. After an amount sync, this is the new amount. |
| `status` | The status of the easyCredit transaction: `PREAUTHORIZED`. |
| `paymentType` | The final payment type: `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. The shopper can change it on the easyCredit page. |
| `decision` | The easyCredit decision. Without an amount sync, it is the easyCredit value, as in Get Payment. After an amount sync, it comes from the easyCredit answer to the update. |

For a `BILL_PAYMENT` after an amount sync, easyCredit still sends installment values. The connector removes them. Then `decision` has no `interest`, `installment` and `lastInstallment`, `numberOfInstallments` is `1`, and `totalValue` equals `orderValue`.

```json
{
    "webShopId": "<webShopId>",
    "amount": 504.95,
    "status": "PREAUTHORIZED",
    "paymentType": "INSTALLMENT_PAYMENT",
    "decision": {
        "orderValue": 504.95,
        "interest": 13.10,
        "totalValue": 518.05,
        "decisionOutcome": "POSITIVE",
        "numberOfInstallments": 12,
        "installment": 43.20,
        "lastInstallment": 42.85
    }
}
```

For an installment payment, read the interest with [Get Payment](./GetPayment.md) as in the regular checkout, see [Showing the interest on the storefront](./GetPayment.md#showing-the-interest-on-the-storefront).

<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

The column "After the call" uses the terms [ends the attempt](./AuthorizePayment.md#ends-the-attempt) and [keeps the attempt](./AuthorizePayment.md#keeps-the-attempt). If the connector ends the attempt before it writes the address, the release also removes the placeholder, see [Cart cleanup](./CancelPayment.md#cart-cleanup). "Restart" means: send the shopper back to the cart with a message that asks the shopper to start the easyCredit payment again.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `401` | `invalid_token` | See [Authentication errors](./ErrorResponses.md#authentication-errors). | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |
| `400` | `InvalidSession` | The session has no cart, or the cart of the session does not hold the payment. | No change. | Do not repeat the call. Fix the session or the payment ID. |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment. | No change. | Do not repeat the call. Fix the payment ID. |
| `400` | `PaymentTransactionMissing` | The payment has no `Authorization` transaction with an `interactionId`. | No change. | Do not repeat the call. Fix the payment ID. |
| `404` | `PaymentNotFound` | The payment does not exist. | No change. | Do not repeat the call. Fix the payment ID. |
| `400` | `NotExpressPayment` | [Create Payment](./CreatePayment.md) created the payment, not Create Express Payment. | No change. | Do not call Express Return for this payment. |
| `404` | `CartNotFound` | The cart of the session does not exist. A payment that is not on the cart of the session gets `InvalidSession`. | No change. | Do not repeat the call. Fix the session or the payment ID. |
| `400` | `TransactionNotPreauthorized` | easyCredit reports `OPEN` or `DECLINED`. | Ends the attempt. | Read the payment, see [Classify TransactionNotPreauthorized](#classify-transactionnotpreauthorized). |
| `400` | `TransactionNotPreauthorized` | The `Authorization` transaction is not `Initial`, or easyCredit reports `AUTHORIZED`. | No change. | Read the payment, see [Classify TransactionNotPreauthorized](#classify-transactionnotpreauthorized). |
| `400` | `TransactionExpired` | easyCredit reports `EXPIRED`, or no longer finds the transaction: `404`, `410`, or `400 CONSTRAINT_VIOLATION` on `decision`. | Ends the attempt. | Restart. |
| `400` | `DecisionNotPositive` | The decision is not `POSITIVE`. This also applies to the decision after an amount sync. | Ends the attempt. | Restart. |
| `400` | `ExpressShippingModeNotSupported` | The cart has the shipping mode `Multiple`. | Ends the attempt. | Restart. |
| `400` | `InvalidShippingAddress` | easyCredit sent no shipping address. | Ends the attempt. | Restart. |
| `400` | `AddressesUnmatched` | The address is not in `DE`, or the invoice address differs from the shipping address, the name included. | Ends the attempt. | Restart. |
| `400` | `InvalidAddress` | The address from easyCredit is not complete. | Ends the attempt. | Restart. |
| `400` | `NoShippingMethod` | No shipping method matches the address. The cart gets no shopper data. | Ends the attempt. | Restart. |
| `400` | `ShippingMethodNotChangeable` | The shop froze the cart with `HardFreeze`, and its shipping method does not match the address. The cart gets no shopper data. | Ends the attempt. | Restart. |
| `400` | `CommercetoolsError` | commercetools rejected the cart update with the shopper data and the shipping method. | Ends the attempt. | Restart. |
| `400` | `InvalidAmount`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems`, `CorporateCustomerNotAllowed`, `InvalidCurrency` | The cart no longer meets the rules of the payment type, see [Get Payment Method](./GetPaymentMethod.md#error-responses). | Ends the attempt. | Restart. |
| `400` | `PaymentTypeNotAvailable` | The payment type is not available for the cart. See [Get Payment Method](./GetPaymentMethod.md#error-responses). | Keeps the attempt. Exception: the shopper changed to a payment type that is off in the connector configuration. Then the call ends the attempt. | A repeated call usually gets the same answer. If the attempt is still open, you can end it with [Cancel Payment](./CancelPayment.md#request-from-your-server), then restart. If the cancel fails, the attempt stays open. |
| `400` | `AmountIncreaseNotPossible` | The total rose after the decision, and easyCredit rejected the update. See [Shipping costs and amount sync](#shipping-costs-and-amount-sync). | Ends the attempt. | Restart. |
| easyCredit `4xx` | `TransactionUpdateFailed` | easyCredit rejected the update of the amount for another reason. | Ends the attempt. | Restart. |
| `502`, `504` | `TransactionUpdateFailed` | easyCredit did not answer the update of the amount, or answered with `5xx` or with a body that the connector cannot read. | Keeps the attempt. | Call again. The repeated call reads if easyCredit applied the update. |
| `408`, `409`, `429` | `TransactionUpdateFailed` | easyCredit refused the update of the amount for now. | Keeps the attempt. | Call again. |
| `502` | `PaymentTypeUnknown` | easyCredit sent no payment type, or an unknown one, for a `BILL_PAYMENT` payment. | Keeps the attempt. The cart already has the shopper data, the email and the shipping method from step 5. | Do not repeat the call. End the attempt with [Cancel Payment](./CancelPayment.md#request-from-your-server), then restart. If the cancel fails, the attempt stays open. |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed`, `EasyCreditUnavailable` | The connector could not check the cart for the payment type. See [Get Payment Method](./GetPaymentMethod.md#error-responses). | Keeps the attempt. | Call again later. |
| `409`, `5xx` | `ConcurrentModification`, `CommercetoolsError` or `TransactionLookupFailed` | A temporary error while the connector reads or writes data. See [Temporary errors](#temporary-errors). | Keeps the attempt. | Call again. |

<br />

## Side effects

On success, the call changes these values:

- **Cart:** the billing and shipping address from easyCredit, the email for a guest, and the shipping method. The cart stays `Active`. The authorization freezes the cart.
- **Payment:** the payment type that the shopper selected on the easyCredit page. If the connector changed the shipping method, `easyCreditExpressShippingMethod` records the new method, see [Stored express flag](./CreateExpressPayment.md#stored-express-flag).
- **Amount:** if the cart total differs from the easyCredit order value, the connector syncs the amount, see [Shipping costs and amount sync](#shipping-costs-and-amount-sync).

You can repeat the call. A second call finds the address and the amount already in sync and changes nothing.

<br />

## How it works

### Workflow

1. The connector checks the payment against the cart of the session and against easyCredit.
2. The connector ends the attempt if easyCredit reports `OPEN`, `DECLINED` or `EXPIRED`, or no longer finds it.
3. The connector reads the address and the contact data from the easyCredit transaction and checks them.
4. The connector selects the shipping method for the easyCredit country, see [Shipping method](#shipping-method).
5. The connector writes the address, the guest email and the shipping method in one cart update.
6. The connector syncs the payment type that the shopper selected on the easyCredit page.
7. The connector validates the cart for this payment type as in [Create Payment](./CreatePayment.md).
8. The connector reads the payment again. The `Authorization` transaction must still be `Initial`.
9. If the cart total differs from the easyCredit order value, the connector syncs the amount.

Details of the steps:

- **Step 3:** the address must be complete and in `DE`. An invoice address that the shopper entered on the easyCredit page must be the same as the shipping address, the name included. The cart gets one address as billing and shipping address, as Create Payment requires.
- **Step 6:** the payment type sync is the same as in [Get Payment](./GetPayment.md).
- **Step 7:** the connector checks the addresses, the private person rule, the currency, the limits and the [excluded cart items](./GetPaymentMethod.md#excluded-cart-items).
- **Step 8:** a concurrent call, for example [Cancel Payment](./CancelPayment.md), can change the `Authorization` transaction during the call. Then the connector writes nothing and returns `400 TransactionNotPreauthorized`.
- **Step 9:** see [Shipping costs and amount sync](#shipping-costs-and-amount-sync).

```mermaid
sequenceDiagram
    participant S as Storefront
    participant C as Connector
    participant CT as commercetools
    participant EC as easyCredit

    S->>C: POST /payments/express/{paymentId}/return (X-Session-Id)
    C->>CT: get session cart and payment
    C->>EC: GET transaction
    alt not PREAUTHORIZED / POSITIVE, or address invalid
        C->>CT: transaction Failure, remove placeholder
        C-->>S: 400
    else
        C->>CT: match shipping methods for the easyCredit country
        C->>CT: set addresses (+ guest email) and shipping method
        C->>CT: sync payment type, validate cart
        opt cart total differs from easyCredit order value
            C->>EC: PATCH transaction (orderValue, items)
            C->>CT: replace Authorization transaction, record interest
        end
        C-->>S: 200 summary
    end
```

### Shipping method

Before the connector writes to the cart, it selects the shipping method for the easyCredit country:

- If the method on the cart matches, the connector keeps this method. Usually this is the default method that [Create Express Payment](./CreateExpressPayment.md#shipping-costs) set.
- Otherwise the connector selects the default matching method.
- If no method matches, the attempt ends with `400 NoShippingMethod`. The cart gets no shopper data.
- If the shop froze the cart with `HardFreeze` and the method must change, the attempt ends with `400 ShippingMethodNotChangeable`. The cart gets no shopper data.

A cart frozen with `HardFreeze` accepts the address and the email, but not a new shipping method (see [Test notes](#test-notes)). Such a cart keeps its matching method. If commercetools rejects the cart update with `400`, the attempt ends. The error response and the logs contain only the error code and the field, not the rejected value.

<a id="customer-data"></a>
### Shopper data

| | Guest | Logged-in customer (`cart.customerId` set) |
| --- | --- | --- |
| Cart email | Email from easyCredit | Account email, not changed |
| Billing and shipping address | Address from easyCredit | Address from easyCredit, on the cart only, not saved to the address book |
| Customer account | None. No login, no lookup or merge by email | Cart and order stay linked to the account |

The connector copies only these values of the shopper:

- The name: `firstName` and `lastName`.
- The address: street (`streetName` and `streetNumber`, split from the easyCredit address line), `additionalStreetInfo`, `postalCode`, `city` and `country`.
- The mobile number, as `phone` and `mobile`.

The name comes from the easyCredit shipping address. If this name is missing, the connector uses the name in the easyCredit `customer` object. The connector does not read birth date, bank account, income and employment. The connector does not write these values to the cart, the payment, the order or the logs. The response contains no shopper data.

### Classify TransactionNotPreauthorized

The response is the same for each cause of `TransactionNotPreauthorized`. To get the cause, read the payment again after the call. Use the state of its `Authorization` transaction:

| `Authorization` state | Cause | Shop action |
| --- | --- | --- |
| `Failure` | The call ended the attempt, because easyCredit reports `OPEN` or `DECLINED`. Or the attempt ended before the call, for example through [Cancel Payment](./CancelPayment.md). | Restart. |
| `Pending` or `Success` | A concurrent [Authorize Payment](./AuthorizePayment.md) call sent the authorization. | Do not repeat the call. Continue with the order, see [Authorize and create the order](./CommercetoolsFrontendIntegration.md#authorize-and-create-the-order). |
| `Initial` | Usually easyCredit reports `AUTHORIZED`: an earlier [Authorize Payment](./AuthorizePayment.md) call sent the authorization request, but could not write `Pending`. The cart is frozen and has the easyCredit address. Rarely, easyCredit reports `OPEN` or `DECLINED`, and the connector could not write `Failure`. Then the cart still has the placeholder address, and Authorize Payment fails. | Do not repeat Express Return. Show the review step and call Authorize Payment. If easyCredit authorized the payment, Authorize Payment sets `Success`. Otherwise it answers with an error, see [Error responses](./AuthorizePayment.md#error-responses). |

### Temporary errors

These errors keep the attempt, and a repeated call can succeed:

- A `409` or a `5xx` from commercetools or easyCredit while the connector reads or writes data.
- A `409` while the connector replaces the CT transaction after the update of the amount.

The connector can set a new shipping method in place of the old one. Before the cart update, the connector records this method on the payment, see [Stored express flag](./CreateExpressPayment.md#stored-express-flag). If this record fails, the call stops before the cart changes. If commercetools rejects the cart update with `400`, the connector restores the method that it recorded before. After a `409`, a `5xx` or no answer, the record stays, because the method can be on the cart.

<br />

## Shipping costs and amount sync

easyCredit finances the cart total including shipping (`orderValue`). [Create Express Payment](./CreateExpressPayment.md#shipping-costs) already includes the shipping costs of the default method, so the total usually stays the same after the return. If another method matches the easyCredit address, or if the shopper changes the method, the total changes. The cart has no interest line, so the connector compares the cart total directly with the easyCredit `orderValue` (in cents).

easyCredit accepts only a lower or equal `orderValue`. easyCredit rejects any increase, even by one cent (see [Test notes](#test-notes)). Thus a higher total ends the attempt with `400 AmountIncreaseNotPossible`. TeamBank's plugins also reset the payment when the update fails.

If the two totals differ, the connector:

1. sends `PATCH /transaction/{technicalTransactionId}` with `orderValue` (the cart total), `numberOfProductsInShoppingCart` and `shoppingCartInformation`. easyCredit accepts this request only while the transaction is `PREAUTHORIZED`. easyCredit answers with a new decision.
2. requires the decision of the answer to be `POSITIVE`.
3. replaces the CT `Authorization` transaction, because commercetools cannot change a transaction amount. The connector sets the old transaction to `Failure`. It adds a new `Initial` transaction with the new amount, the same `interactionId` and the same custom fields. `amountPlanned` follows the new amount. The connector always uses the transaction that is not `Failure`.
4. stores `easyCreditInterest` and `easyCreditTotalValue` from the answer on the new transaction.

A rejected PATCH or a decision that is not `POSITIVE` ends the attempt. A PATCH without a clear answer keeps the attempt, because easyCredit can have changed the amount. Examples are no answer, a `5xx` or a body that the connector cannot read (`502` or `504 TransactionUpdateFailed`). A repeated call then reads the new `orderValue` and only replaces the CT transaction.

If easyCredit answers `408`, `409` or `429`, the connector also keeps the attempt, because easyCredit did not reject the new total itself. A repeated call sends the PATCH again. A commercetools error in step 3 also keeps the attempt. An example is a `409` from a second return call that replaced the transaction first. A repeated call finds easyCredit already updated and only replaces the transaction.

Before the PATCH, the connector validates the limits for the new total. The later authorization needs no amount: easyCredit authorizes the updated `orderValue`.

<br />

## Changes after the return

easyCredit cannot change the address of an existing transaction. easyCredit also requires that the order uses the address that the shopper entered on the easyCredit page. Show the billing and shipping address read-only on the confirm page of an express order. If the shopper wants another address, discard the express attempt (for example with [Cancel Payment](./CancelPayment.md)) and start the easyCredit payment again.

Before [Authorize Payment](./AuthorizePayment.md#express-payments) sends the authorization request, Authorize Payment checks the address again. Authorize Payment also syncs a total that changed after the return in the same way as this call. Examples are another shipping method or a removed discount code.

An expired transaction (see [expiry](./CreatePayment.md#switching-in-the-shop-checkout)) ends the attempt, so the shopper can start a new express checkout. For an expired transaction, this call returns `400 TransactionExpired`. For the answers of Authorize Payment, see [Authorize Payment](./AuthorizePayment.md#workflow), step 3.

<br />

## Test notes

- 2026-11-15, easyCredit sandbox: easyCredit rejected a `PATCH` with a higher `orderValue`, also an increase by one cent.
- 2026-11-25, commercetools: a cart frozen with `HardFreeze` accepted the address and the email, and rejected `setShippingMethod`.
