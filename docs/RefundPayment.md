# Refund Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [Handling notification](#handling-notification)

## Overview

This endpoint starts a refund for an easyCredit payment of the type `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. It works for full and partial refunds, for several refunds on the same payment and for refunds before the capture. The connector adds a `Refund` transaction and sends the refund to easyCredit. The call returns `202` with the commercetools payment. easyCredit books the refund asynchronously, and the booking notification completes the `Refund` transaction.

A refund is a back-office call. Send it from a Merchant Center custom application, your order management system or a server job. Do not send it from the storefront.

Behavior changes for existing integrations, installment included, are in the changelog: [1.2.0](../CHANGELOG.md#breaking-changes-in-120) and [1.1.0](../CHANGELOG.md#upgrade-notes).

An order can have more than one easyCredit payment. Refund the payment with a `Success` `Authorization` transaction, see [Find the used payment](./CommercetoolsFrontendIntegration.md#find-the-used-payment).

<a id="api-endpoint"></a>

| Item | Value |
| --- | --- |
| Method and path | `POST /payments/{paymentId}/refund` |
| Authentication | Access token (`Authorization: Bearer`) with one of the scopes `manage_payments`, `manage_checkout_payment_intents` or `manage_project`. Get the token from the commercetools auth endpoint with your commercetools credentials. |
| Caller | Back office: a Merchant Center custom application, your order management system or a server job |
| Success | `202` with the commercetools payment |

### Conditions

1. You give a valid `paymentId`. It belongs to an easyCredit payment (`paymentMethodInfo.paymentInterface` is `easycredit`).
2. The payment has an `Authorization` transaction in state `Success` and an `interactionId`.
3. The request has a commercetools access token. The token has one of the scopes `manage_payments`, `manage_checkout_payment_intents` or `manage_project`.
<br />

## Request

```http
POST https://<processor-url>/payments/{paymentId}/refund
Authorization: Bearer <access_token>
Content-Type: application/json
```

| Field | Rule |
| --- | --- |
| `amount` | Required. The amount to refund, as a JSON number in EUR major units (for example `2.5` for 2 EUR 50 cent). Do not send a string or cents. The amount must be greater than 0 and have at most two decimal places. The amount must not be more than the [remaining amount](#workflow) (step 4). |

```json
{
    "amount": 2.5
}
```
<br />

## Response

The call returns `202`. The body is the commercetools payment, after the connector added the new `Refund` transaction. The connector returns `202` also if easyCredit rejects the refund. The state of the new `Refund` transaction shows the result.

| Field | Meaning |
| --- | --- |
| `id`, `version` | The ID and the version of the commercetools payment. |
| `amountPlanned` | The amount of the payment. |
| `transactions` | All transactions of the payment. The list contains the new `Refund` transaction. |

The new `Refund` transaction is the newest transaction with `type` `Refund`. The connector sets its `timestamp` to the time of the call. If you send several refunds for the same payment at the same time, compare the transaction IDs with the IDs before your call.

The state of the new `Refund` transaction depends on the easyCredit answer. The connector logs the easyCredit error.

| easyCredit answer | State of the new `Refund` transaction |
| --- | --- |
| `202` | `Pending`. The notification completes the transaction. If the connector cannot save the `Pending` state, the transaction stays `Initial`. The notification also completes this transaction. |
| `4xx`, `401` and `403` included | `Failure`. Nothing was booked. You can send the refund again. |
| `5xx`, no answer within 10 seconds, not reachable, or a `2xx` other than `202` | `Pending`, because easyCredit can still book the refund. The notification completes the transaction. |

**Do not send a `Pending` refund again**, for example after a timeout of your request or of easyCredit. A new request is a new refund with its own `bookingId`. Read the `Refund` transactions of the payment instead. Send the refund again only if the earlier refund is `Failure`.

Example (shortened, the payment has more fields):

```json
{
    "id": "8efc676b-1069-4378-87e2-ad3bba70e35b",
    "version": 7,
    "amountPlanned": {
        "type": "centPrecision",
        "currencyCode": "EUR",
        "centAmount": 10000,
        "fractionDigits": 2
    },
    "transactions": [
        {
            "id": "1d0a3c5e-7b2f-4c11-9a8e-2f6b5d4c3a21",
            "timestamp": "2026-11-20T09:12:44.000Z",
            "type": "Authorization",
            "amount": { "type": "centPrecision", "currencyCode": "EUR", "centAmount": 10000, "fractionDigits": 2 },
            "interactionId": "V8RW8H",
            "state": "Success"
        },
        {
            "id": "6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e",
            "timestamp": "2026-11-27T14:03:10.000Z",
            "type": "Refund",
            "amount": { "type": "centPrecision", "currencyCode": "EUR", "centAmount": 250, "fractionDigits": 2 },
            "state": "Pending"
        }
    ]
}
```
<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

The API does not return easyCredit errors of the refund request as error responses, see [Response](#response).

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidJsonInput` | The body is not a JSON object, or `amount` is not a number, for example `"abc"`. | No change. | Do not retry. Fix the request. |
| `400` | `RequiredField` | The body has no `amount`. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidRefundAmount` | The amount is not greater than 0, or it has more than two decimal places. | No change. | Do not retry. Fix the amount. |
| `400` | `RefundAmountExceeded` | The amount is more than the payment `amountPlanned` minus the refunds that did not fail. The amount is also too high without the open refunds. | No change. | Send a lower amount. |
| `400` | `RefundsPending` | The amount is more than the payment `amountPlanned` minus the refunds that did not fail. The amount fits without the open refunds. | No change. | Send a lower amount. If an open refund fails, you can send the amount again. See [Open refunds](#open-refunds). |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment (`paymentMethodInfo.paymentInterface` is not `easycredit`). | No change. | Do not retry. Fix the request. |
| `400` | `PaymentNotAuthorized` | The payment has no `Authorization` transaction in state `Success` with an `interactionId`. This is true while the authorization is still `Pending`, for example before the authorize callback arrives. | No change. | Wait for the `Success` state. Then call again. |
| `400` | `RefundTransactionMissing` | The connector added the `Refund` transaction, but could not find it in the answer of commercetools. This is not expected. | A `Refund` transaction in state `Initial` can exist. The connector sent nothing to easyCredit. | Read the `Refund` transactions of the payment before you send the refund again. |
| `404` | `PaymentNotFound` | No payment exists for `paymentId`. | No change. | Do not retry. Fix the request. |
| `409` | `ConcurrentModification` | Another request changed the payment while the connector added the `Refund` transaction. The connector sent nothing to easyCredit. | No change. | Send the refund again. |
| commercetools status | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | easyCredit rejected the refund, and the connector could not save the `Failure` state. Nothing was booked. | `Initial`. | Send the refund again. |
| `500` | `General` | The connector got an error that it does not expect, for example a request without a body and with the header `Content-Type: application/json`. | Unknown. | Read the `Refund` transactions of the payment before you send the refund again. |
| `401`, `403` | `invalid_token`, `insufficient_scope` | See [Authentication errors](./ErrorResponses.md#authentication-errors). | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |

An amount that is too high:

```json
{
    "message": "The refund amount cannot be greater than the payment amount minus the refunds that did not fail",
    "statusCode": 400,
    "errors": [
        {
            "code": "RefundAmountExceeded",
            "message": "The refund amount cannot be greater than the payment amount minus the refunds that did not fail"
        }
    ]
}
```

If the amount fits without the open refunds:

```json
{
    "message": "The refund amount cannot be greater than the payment amount minus the refunds that did not fail. Open refunds keep their amount until easyCredit completes their booking",
    "statusCode": 400,
    "errors": [
        {
            "code": "RefundsPending",
            "message": "The refund amount cannot be greater than the payment amount minus the refunds that did not fail. Open refunds keep their amount until easyCredit completes their booking",
            "fields": {
                "openRefundCentAmount": 5000,
                "currencyCode": "EUR",
                "openRefunds": [
                    { "transactionId": "<Refund transaction ID>", "state": "Initial", "centAmount": 5000 }
                ]
            }
        }
    ]
}
```
<br />

## Side effects

- The connector adds a `Refund` transaction in state `Initial` with the refund amount. Then it sets the transaction to `Pending` or `Failure`, see [Response](#response).
- The connector sends the refund to easyCredit, with the ID of the new `Refund` transaction as `bookingId`.
- The connector settles open refunds of the payment from the easyCredit bookings, see [Open refunds](#open-refunds).
<br />

## How it works

### Workflow

1. **Check the amount**: the amount must be greater than 0 and have at most two decimal places.
   - The connector checks this first, before it reads the payment or easyCredit.
2. **Read the payment**: the commercetools payment must exist.
   - `paymentMethodInfo.paymentInterface` must be `easycredit` (otherwise `400 InvalidPaymentMethod`).
   - The payment must have an `Authorization` transaction in state `Success` with an `interactionId`.
   - The `interactionId` is the easyCredit transaction ID (otherwise `400 PaymentNotAuthorized`).
3. **Settle open refunds**: the connector settles open refunds from the easyCredit bookings, see [Open refunds](#open-refunds).
4. **Check the remaining amount**: the amount must be at most the payment `amountPlanned` minus some refunds.
   - These are the amounts of its `Refund` transactions in state `Initial`, `Pending` or `Success`.
   - A `Failure` refund does not count.
   - Two parallel requests cannot both use the same remaining amount.
   - The second request fails with `409` when it adds its `Refund` transaction.
5. **Add a `Refund` transaction**: the connector adds a `Refund` transaction in state `Initial` with the refund amount.
6. **Send the refund to easyCredit**: the connector uses the ID of the new `Refund` transaction as `bookingId`.
   - Each request uses its own ID, also when another refund of the payment is still `Initial` or `Pending`.
   - easyCredit answers an accepted refund request with `202`, see the [easyCredit docs](https://developer.easycredit-ratenkauf.de/documentation/dokumentation-transaction-api-v3/).
7. **Save the state**: the connector sets the `Refund` transaction to `Pending` or `Failure`, see [Response](#response).
   - If another request changed the payment at the same time, the connector repeats the state change on the latest version.
   - If the connector still cannot save `Pending`, the API returns `202` with the transaction in state `Initial`.
   - If the connector cannot save `Failure`, the API returns the commercetools error. You can then send the refund again.
8. **Complete the refund**: easyCredit processes the refund asynchronously, so the connector does not wait for it.
   - The booking notification completes the `Refund` transaction, see [Handling notification](#handling-notification).

You can refund a payment before it is captured. easyCredit accepts the refund of a payment that is not captured yet.

<a id="process"></a>

### Open refunds

If the payment has `Initial` or `Pending` refunds, each refund request first reads the easyCredit bookings, in case a notification did not arrive. A refund with a `DONE` or `FAILED` booking gets `Success` or `Failure`. The connector checks the remaining amount after this step. If the connector cannot read easyCredit or easyCredit sends no `bookings`, the request continues and the refunds stay open. A capture request settles them the same way.

If the amount fits only without the open refunds, the refund request returns `400 RefundsPending`. `fields.openRefundCentAmount` is the sum of the open refunds in cents, and `fields.currencyCode` is the currency of this sum. `fields.openRefunds` lists the open refunds.

There are two exceptions. A payment that is already captured (`Charge` in state `Success`) returns `204` before the read. For a payment with another `Charge`, a failed read fails the capture. See [Capture Payment](./CapturePayment.md#workflow).

Only a booking completes a refund. A refund without an easyCredit booking stays `Initial` or `Pending` at any age, and its amount stays reserved. Only easyCredit knows if it booked the refund, and a booking can still appear later.

A refund or capture request that reads the bookings logs such refunds as a warning. A notification with a completed refund booking does the same. The log text is `Refunds without an easyCredit booking stay open and keep their amount`, with their IDs, states and amounts. If such a refund stays open, do these steps:

- Check the transaction in the easyCredit merchant portal.
- If easyCredit never booked the refund, set the `Refund` transaction to `Failure` with the commercetools API (`changeTransactionState`). This frees its amount.
- If easyCredit booked the refund under another `bookingId`, set the `Refund` transaction to the state of that booking. Earlier versions booked a refund under another `bookingId` while an older refund was still `Initial`.
<br />

## Handling notification

easyCredit notifies the connector when it completes a refund. easyCredit calls the [Benachrichtigungs-URL](https://developer.easycredit-ratenkauf.de/documentation/anleitung-einbindung-transaction-api-v3/#2003044967732465) (notification URL). The endpoint of the connector is `GET /easycredit-notification`. To register the URL, see [Notification URL](./CommercetoolsFrontendIntegration.md#notification-url).

easyCredit sends the easyCredit `transactionId` as a URL parameter, for example `/easycredit-notification?vorgangskennung=V8RW8H` (see [Terms](./CommercetoolsFrontendIntegration.md#terms)). The connector then does these steps:

1. The connector reads this easyCredit transaction.
2. The connector finds the commercetools payment by the `bookingId` of the first completed refund booking. This is the ID of a commercetools `Refund` transaction.
3. The connector sets each `Initial` or `Pending` refund whose ID matches a completed booking to `Success` (booking `DONE`) or `Failure` (booking `FAILED`).

If there is no completed refund booking, the connector does not search for a payment for the refunds and changes no refund. If easyCredit sends the transaction without `bookings`, the notification changes nothing and answers `204`.

You can also call the endpoint manually, for example if a refund stays `Pending` because a notification did not arrive.
