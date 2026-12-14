# Get Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
  * [Workflow](#workflow)
  * [Payment type in the response](#payment-type-in-the-response)
  * [Values while the status is OPEN](#values-while-the-status-is-open)
  * [Errors after a switch on the easyCredit page](#errors-after-a-switch-on-the-easycredit-page)
  * [Showing the interest on the storefront](#showing-the-interest-on-the-storefront)

## Overview

This call gets the state of an easyCredit payment. The connector reads the commercetools payment and gets the easyCredit transaction with the `easyCreditTechnicalTransactionId` of the `Authorization` transaction. The response has the payment type, the amount, the webshop ID, the easyCredit status and the decision. The shop calls this endpoint after the shopper returns from easyCredit, for example to show the order summary and the interest. If the shopper switched the payment type on the easyCredit page, this call writes the final type to the payment, see [Side effects](#side-effects).

| Property | Value |
| --- | --- |
| Method and path | `GET /payments/{paymentId}` |
| Authentication | Session (`X-Session-Id`) |
| Caller | Summary component in the browser, or the BFF |
| Success | `200 OK` |

## Request

```http
GET https://<processor-url>/payments/{paymentId}
X-Session-Id: <session_id>
```

To get the `X-Session-Id`, see the [commercetools Sessions API documentation](https://docs.commercetools.com/checkout/installing-checkout#create-checkout-sessions).

| Parameter | Rule |
| --- | --- |
| `paymentId` (path) | Required. The ID of an easyCredit payment in commercetools. The payment must have an `Authorization` transaction with an `interactionId`. |

<a id="response-format"></a>
## Response

Status: `200 OK`.

| Field | Meaning |
| --- | --- |
| `webShopId` | The easyCredit webshop ID from the connector configuration. |
| `amount` | The amount of the `Authorization` transaction of the CT payment, in EUR. |
| `status` | The status of the easyCredit transaction, for example `OPEN`, `PREAUTHORIZED` or `AUTHORIZED`. |
| `paymentType` | `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. See [Payment type in the response](#payment-type-in-the-response). |
| `decision.orderValue` | The order value of the easyCredit transaction in EUR, without interest. Always present. |
| `decision.decisionOutcome` | The decision of easyCredit, for example `POSITIVE`. Always present. |
| `decision.interest` | Optional. The interest in EUR. |
| `decision.totalValue` | Optional. The total amount that the shopper repays in EUR: `orderValue` plus `interest`. |
| `decision.numberOfInstallments` | Optional. The number of installments. |
| `decision.installment` | Optional. The amount of each installment in EUR. |
| `decision.lastInstallment` | Optional. The amount of the last installment in EUR. |
| `decision.mtan` | Optional. `required` and `successful` of the easyCredit mTAN check. |
| `decision.bankAccountCheck` | Optional. `required` of the easyCredit bank account check. |

easyCredit sends a JSON `null` for the optional `decision` fields that do not apply. The connector removes each `null` field of `decision` from the response. The response then does not contain the field, and the field is never `0`. For the values while the easyCredit status is `OPEN`, see [Values while the status is OPEN](#values-while-the-status-is-open).

Example for an installment payment:

```json
{
  "webShopId": "<webShopId>",
  "amount": 2614.79,
  "status": "PREAUTHORIZED",
  "paymentType": "INSTALLMENT_PAYMENT",
  "decision": {
    "interest": 90.93,
    "totalValue": 2705.72,
    "orderValue": 2614.79,
    "decisionOutcome": "POSITIVE",
    "numberOfInstallments": 6,
    "installment": 451,
    "lastInstallment": 450.72,
    "mtan": {
      "required": false,
      "successful": false
    },
    "bankAccountCheck": {
      "required": false
    }
  }
}
```

Example for a pay by invoice payment after the shopper completed the easyCredit page. The response has no `interest`, and `totalValue` equals `orderValue`:

```json
{
  "webShopId": "<webShopId>",
  "amount": 150,
  "status": "PREAUTHORIZED",
  "paymentType": "BILL_PAYMENT",
  "decision": {
    "totalValue": 150,
    "orderValue": 150,
    "decisionOutcome": "POSITIVE"
  }
}
```

<a id="failure-modes-for-the-frontend"></a>
## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment. | No change. | Do not retry. Send the ID of an easyCredit payment. |
| `400` | `PaymentTransactionMissing` | The payment has no `Authorization` transaction with an `interactionId`. | No change. | Do not retry. Send the ID of an easyCredit payment that Create Payment created. |
| `404` | `PaymentNotFound` | No payment exists for `paymentId`. | No change. | Do not retry. Send the ID of an existing payment. |
| `400` | `InvalidAmount`, `InstallmentPaymentExcludedItems`, `BillPaymentExcludedItems`, `CorporateCustomerNotAllowed`, `AddressesUnmatched`, `InvalidBillingAddress`, `InvalidShippingAddress`, `InvalidAddress`, `InvalidCurrency` | On the easyCredit page, the shopper switched to a payment type that does not fit the cart. For the meaning of each code, see [Get Payment Method](./GetPaymentMethod.md#error-responses). | Ends the attempt. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `400` | `PaymentTypeNotAvailable` | The shopper switched to a payment type that is off in the connector configuration. | Ends the attempt. | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `400` | `PaymentTypeNotAvailable` | The shopper switched to a payment type that the easyCredit webshop configuration does not offer. | Keeps the attempt. | See [Errors after a switch on the easyCredit page](#errors-after-a-switch-on-the-easycredit-page). |
| `400` | `ExpressShippingModeNotSupported` | Express payment with the placeholder address only: the shopper switched the payment type, and the cart has `shippingMode: Multiple`. | Keeps the attempt. | See [Errors after a switch on the easyCredit page](#errors-after-a-switch-on-the-easycredit-page). |
| `503` | `InstallmentPaymentCheckFailed`, `BillPaymentCheckFailed` | The shopper switched the payment type, and the connector could not check the cart items for the final type. | Keeps the attempt. | Call again later. |
| `503` | `EasyCreditUnavailable` | The shopper switched the payment type, and the connector has no fresh easyCredit webshop configuration. | Keeps the attempt. | Call again after `Retry-After` seconds. |
| `502` | `PaymentTypeUnknown` | easyCredit sent no usable payment type for a pay by invoice payment that waits for its authorization. | No change. The CT transaction stays `Initial`. | Do not continue with this payment. |
| The status from easyCredit | `TransactionLookupFailed` | The connector could not get the easyCredit transaction. | No change. | Call again later. |
| The status from commercetools, for example `409` | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | The connector could not read the cart or write the final payment type. | Keeps the attempt. | Call again. |
| `404` | `CartNotFound` | The shopper switched the payment type on the easyCredit page, and no cart holds the payment anymore. | No change. | Do not retry. Read the cart of the session. |
| `401` | `invalid_token` | The session is missing, not valid or expired. | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |
| `500` | `General` | An unexpected error. | No change. | See [Error responses](./ErrorResponses.md#rules-for-the-shop). |

## Side effects

This call is a `GET`, but it can write to commercetools. It runs the [sync of the final payment type](./AuthorizePayment.md#sync-the-final-payment-type) with the rules of Authorize Payment. These rules include the [validation of the final type](./AuthorizePayment.md#validation-of-the-final-type) and the [missing payment type](./AuthorizePayment.md#easycredit-sends-no-payment-type). This call never freezes the cart. This call writes these changes:

- A switch updates `paymentMethodInfo.method` and `paymentMethodInfo.name` of the CT payment. Installment gets `easycredit` with `easyCredit Ratenkauf`. Pay by invoice gets `BILL_PAYMENT` with `easyCredit Rechnung`.
- A switch to a payment type that does not fit the cart [ends the attempt](./AuthorizePayment.md#ends-the-attempt).
- For installment payments, the connector writes `easyCreditInterest` and `easyCreditTotalValue` on the CT transaction, see [Transaction custom fields](./CreatePayment.md#transaction-custom-fields). After a switch to pay by invoice, the connector removes these fields. The connector does not retry a failed write of these fields. It logs a warning, and the response does not change. The next Get Payment, Authorize Payment or easyCredit callback writes the fields again.

## How it works

### Workflow

1. **Get the payment:** The connector gets the payment from commercetools with the `paymentId`.
2. **Validate the payment:** The payment must be an easyCredit payment. It must have an `Authorization` transaction with an `interactionId`.
3. **Get the easyCredit transaction:** The connector reads the `easyCreditTechnicalTransactionId` custom field of the CT transaction. With this value, the connector gets the easyCredit transaction.
4. **Sync the final payment type:** The shopper can switch the payment type on the easyCredit page, see [Create Payment](./CreatePayment.md#switching-on-the-easycredit-page). The connector syncs the CT payment with the type of the easyCredit transaction, see [Side effects](#side-effects).
5. **Return the result:** The connector combines data from commercetools (the payment amount) and from easyCredit (the status, the decision and the final payment type).

### Payment type in the response

`paymentType` is the final payment type from the easyCredit transaction (`transaction.paymentType`). If the shopper switched on the easyCredit page, this type can differ from the type that the payment had at creation. In these cases, `paymentType` is the type in `paymentMethodInfo.method` of the CT payment:

- easyCredit sends no type or a type that the connector does not know.
- The connector does not sync the payment (see [Side effects](#side-effects)).

The connector reports the legacy method `easycredit` as `INSTALLMENT_PAYMENT`.

### Values while the status is OPEN

While the easyCredit status is `OPEN`, easyCredit reports installment values (`interest`, `totalValue`) even for a `BILL_PAYMENT`. These values are only a preview. If you render a summary at that time, the summary shows a plan. After the shopper completes the easyCredit page, a pay by invoice decision has no `interest`, and `totalValue` equals `orderValue`.

### Errors after a switch on the easyCredit page

The connector checks the cart for the final payment type only after a type switch. The easyCredit status must be `PREAUTHORIZED`, and the CT transaction must be `Initial`. A cart error that the shopper cannot fix by waiting ends the attempt. All other errors keep the attempt, so that an outage cannot destroy a credit decision. For the full rules, see [Validation of the final type](./AuthorizePayment.md#validation-of-the-final-type).

If an error keeps the attempt, the connector changes nothing, and you can call again. If the error continues, call the [cancel webhook](./CancelPayment.md), or let the shopper select another payment method. A new Create Payment call then discards this attempt, see [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout).

### Showing the interest on the storefront

The interest is not part of the commercetools cart, the payment or the order. The cart total, the `Authorization` transaction and the order total are the goods value (`orderValue`). The shopper pays the total with interest. Thus we recommend that the storefront shows the interest as a separate item, with the total that includes the interest. The interest and the total are for display only. The cart has no interest line item, and the amounts for the authorization do not change.

Get the interest from one of two places:

| Source | Use it for | Fields |
| --- | --- | --- |
| `decision` in the response of this call | The order summary immediately after the shopper returns from easyCredit. The connector gets these values from easyCredit on each call. | `interest`, `totalValue`, `numberOfInstallments`, `installment`, `lastInstallment` |
| Custom fields of the `Authorization` transaction on the CT payment | Later views, for example the order confirmation page, emails or a back office. We recommend that these views do not call the connector. | `easyCreditInterest`, `easyCreditTotalValue`, see [Create Payment](./CreatePayment.md#transaction-custom-fields) |

Rules for rendering:

- Render the interest only after the shopper returned from easyCredit, when the easyCredit `status` is `PREAUTHORIZED` or `AUTHORIZED`. Do not render the values of the status `OPEN`, see [Values while the status is OPEN](#values-while-the-status-is-open).
- Render the interest only if the payment is an installment payment (`paymentType` is `INSTALLMENT_PAYMENT`) and `interest` is present. For `BILL_PAYMENT`, show no interest line.
- Render the interest only if `decisionOutcome` is `POSITIVE`.
- Render the interest only if `orderValue` equals the cart total. A decision for another amount is stale, for example after the shopper changed an express cart after the return. [Authorize Payment](./AuthorizePayment.md) handles the changed amount.
- Read the `Authorization` custom fields only when `paymentMethodInfo.method` of the payment is not `BILL_PAYMENT` (installment payments have `easycredit`). If the shopper switches to pay by invoice, the connector removes the fields. If this removal fails, a stale value can stay until the next Get Payment, Authorize Payment or callback, see [Side effects](#side-effects).
- Show `totalValue` as the total amount that the shopper repays. This value equals `orderValue + interest`. Do not calculate the value from the cart total, because the cart total does not include the interest.
- The units are different. `interest`, `totalValue` and `orderValue` are decimal EUR amounts (`17.05`). commercetools cart and order amounts are cent amounts (`1705`).
- The custom fields exist only after the connector reads the easyCredit transaction (this call, [Authorize Payment](./AuthorizePayment.md) or the callback). A payment that did not reach this step has no custom fields. A deployment whose 1.1.0 post-deploy step failed also has no custom fields. In these cases, use this call.
- The order that the shop creates from the cart does not contain the interest. If an order confirmation or an ERP export needs the interest, read the custom fields of the `Authorization` transaction of the payment of the order:

```ts
const method = payment.paymentMethodInfo.method;
const isInstallment = method !== 'BILL_PAYMENT';
// After an express amount change, the payment also holds the replaced Authorization in state Failure.
const authorizations = payment.transactions.filter((transaction) => transaction.type === 'Authorization');
const authorization =
  authorizations.find((transaction) => transaction.state === 'Success') ??
  authorizations.find((transaction) => transaction.state !== 'Failure');
const fields = isInstallment ? authorization?.custom?.fields : undefined;
const interest = fields?.easyCreditInterest;
const totalValue = fields?.easyCreditTotalValue;
```
