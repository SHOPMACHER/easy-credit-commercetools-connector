# Capture Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [After a failed capture](#after-a-failed-capture)
* [Capture error field](#capture-error-field)
* [Capture on shipment state](#capture-on-shipment-state)
* [Test notes](#test-notes)

## Overview

This endpoint captures an easyCredit payment of the type `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`. Call it when you ship the order. The connector adds a `Charge` transaction in state `Pending` and sends the capture to easyCredit. The easyCredit booking notification later sets the `Charge` to `Success` or `Failure`. The call returns `204` and captures a payment only once.

With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, the connector also captures the payment when the order changes to `Shipped`. Then the shop does not need to call this endpoint, see [Capture on shipment state](#capture-on-shipment-state).

For pay by invoice (`BILL_PAYMENT`), the capture reports the shipment to easyCredit. The shopper pays 30 days after delivery at the earliest. The flow, the easyCredit bookings and the notification are the same as for installment.

Capture a payment only through the connector (`POST /payments/{paymentId}/capture`). A capture in the easyCredit merchant portal is not supported. The connector reads only capture bookings with `bookingType` `ApiBooking` and `type` `CAPTURE`, so it can fail to record a portal capture. In this case, you must add the `Charge` in commercetools manually, see [After a failed capture](#after-a-failed-capture).

Behavior changes for existing integrations, installment included, are in the changelog: [1.2.0](../CHANGELOG.md#breaking-changes-in-120) and [1.1.0](../CHANGELOG.md#upgrade-notes).

An order can have more than one easyCredit payment. Capture the payment with a `Success` `Authorization` transaction, see [Find the used payment](./CommercetoolsFrontendIntegration.md#find-the-used-payment).

| Item | Value |
| --- | --- |
| Method and path | `POST /payments/{paymentId}/capture` |
| Authentication | Access token (`Authorization: Bearer`) with one of the scopes `manage_payments`, `manage_checkout_payment_intents` or `manage_project` |
| Caller | Back office: your fulfilment system, your order management system or a server job. With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, the connector also runs this capture itself, see [Capture on shipment state](#capture-on-shipment-state). |
| Success | `204 No Content` |

### Conditions

1. You give a valid `paymentId`. It belongs to an existing easyCredit payment.
2. The payment has an `Authorization` transaction in state `Success` and an `interactionId`.
3. The request has a commercetools access token. The token has one of the scopes `manage_payments`, `manage_checkout_payment_intents` or `manage_project`.
<br />

## Request

```http
POST https://<processor-url>/payments/{paymentId}/capture
Authorization: Bearer <access_token>
Content-Type: application/json
```

| Field | Rule |
| --- | --- |
| `trackingNumber` | Optional string with at most 50 characters. The connector sends it to easyCredit. |

The body is required. Send at least `{}`. If the request has no body, the processor returns `500 General` with the header `Content-Type: application/json`, and `400 InvalidJsonInput` without this header.

```json
{
    "trackingNumber": "1Z999AA10123456784"
}
```
<br />

## Response

The call returns `204 No Content` without a body. A `204` does not always mean that easyCredit booked the capture. The `Charge` transaction of the payment shows the state:

| `Charge` state | Meaning |
| --- | --- |
| `Pending` | easyCredit received the capture or still processes it. The booking notification completes the `Charge`. |
| `Success` | easyCredit booked the capture. |
<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidJsonInput` | The body is not valid, for example a `trackingNumber` longer than 50 characters. | No change. | Do not retry. Fix the request. |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment (`paymentMethodInfo.paymentInterface` is not `easycredit`). | No change. | Do not retry. Fix the request. |
| `400` | `PaymentNotAuthorized` | The payment has no `Authorization` transaction in state `Success` with an `interactionId`. This is true while the authorization is still `Pending`, for example before the authorize callback arrives. | No transaction change. | Wait for the `Success` state. Then call again. |
| `400` | `TransactionIsNotAuthorized` | The easyCredit transaction is not `AUTHORIZED`. | No transaction change. | Check the transaction in the easyCredit merchant portal. |
| `404` | `PaymentNotFound` | No payment exists for `paymentId`. | No change. | Do not retry. Fix the request. |
| `400` | `CaptureBookingFailed` | easyCredit failed the capture booking. `fields.reason` holds the easyCredit reason in English, if easyCredit sent one. | `Failure` for a `Pending` `Charge`. Otherwise no transaction change. | Do not retry. See [After a failed capture](#after-a-failed-capture). |
| `409` | `ConcurrentModification` | Another request changed the payment while the connector added the `Charge`. The connector sent nothing to easyCredit. | No transaction change. | Call again. |
| easyCredit `4xx` other than `409` | `CaptureFailed` | easyCredit rejects the capture (`401`, `403` and `429` included). | `Failure` for a new `Charge`. `Pending` for a `Charge` whose capture the connector sent again. | Call again later. |
| easyCredit `5xx` | `CaptureFailed` | easyCredit answers the capture with a server error. easyCredit can still have booked the capture. | `Pending`. | Call again later. |
| `502`, `504` | `CaptureFailed` | easyCredit is not reachable or answers the capture with a `2xx` other than `202` (`502`). Or easyCredit does not answer within 10 seconds (`504`). | `Pending`. | Call again later. |
| easyCredit status, `502`, `504` | `MerchantTransactionLookupFailed` | The connector could not read the easyCredit bookings (workflow step 2). | No transaction change. | Call again later. |
| easyCredit status, `502`, `504` | `TransactionLookupFailed` | The connector could not read the easyCredit transaction (workflow step 3). | No transaction change. | Call again later. |
| `500` | `General` | The connector got an error that it does not expect, for example a request without a body, see [Request](#request). | Unknown. | Check the request. Then call again. |
| `401`, `403` | `invalid_token`, `insufficient_scope` | See [Authentication errors](./ErrorResponses.md#authentication-errors). | No change. | See [Authentication errors](./ErrorResponses.md#authentication-errors). |

easyCredit captures a transaction only once, so a repeated call cannot capture it twice, see [Repeated requests](#repeated-requests).

For the rows with a transaction change or "No transaction change", the connector also writes the error into `easyCreditCaptureError`, see [Capture error field](#capture-error-field). The other rows do not write the field. For `404`, the log shows the warning `Could not write the capture error field on the payment`.

If easyCredit rejects the capture, `code` is `CaptureFailed`. `message` is the easyCredit `title`. `fields` holds the `title` and the `violations`, if easyCredit sent them. If easyCredit sent no `title`, `message` is `Capture failed`. If easyCredit sent no `title` and no `violations`, the error has no `fields`. If easyCredit is not reachable or does not answer, `message` is `Capture failed` and the error has no `fields`.

`TransactionLookupFailed` and `MerchantTransactionLookupFailed` use the same rules, with two differences. If easyCredit sent no `title`, `message` is `An error occurred`. If easyCredit is not reachable or does not answer, `message` is `Transaction lookup failed`.

The values below show only the shape.

```json
{
    "message": "<easyCredit title>",
    "statusCode": 400,
    "errors": [
        {
            "code": "CaptureFailed",
            "message": "<easyCredit title>",
            "fields": {
                "title": "<easyCredit title>",
                "violations": [
                    {
                        "field": "<field>",
                        "message": "<message in English>",
                        "messageDE": "<message in German>"
                    }
                ]
            }
        }
    ]
}
```
<br />

## Side effects

- The connector adds a `Charge` transaction in state `Pending` before it calls easyCredit.
- The connector sets a `Pending` `Charge` to `Success` or `Failure` from the easyCredit capture booking.
- If easyCredit rejects the capture with a `4xx`, the connector sets the new `Charge` to `Failure`.
- The connector settles open refunds from the easyCredit bookings, see [Refund Payment](./RefundPayment.md#open-refunds).
- If the capture of an easyCredit payment fails, the connector writes the error into the payment custom field `easyCreditCaptureError`. A later successful call clears the field. See [Capture error field](#capture-error-field).
<br />

## How it works

### Workflow

1. **Read the payment**: the connector reads the commercetools payment with `paymentId`.
   - If the payment has a `Charge` in state `Success`, the connector returns `204`. It does not call easyCredit.
2. **Read the easyCredit bookings**: the connector reads the easyCredit transaction with its bookings.
   - The connector does this only if the payment has a `Charge` or open refunds.
   - The first capture of a payment without open refunds does not read the bookings. Earlier versions also do this.
   - If the read is only for open refunds and fails, the capture continues. The refunds stay open.
   - If the payment has a `Charge` and the read fails, the connector returns the error. Nothing changes.
   - The read fails if easyCredit answers with an error, is not reachable or does not answer within 10 seconds.
   - The connector settles open refunds from these bookings, as described in [Refund Payment](./RefundPayment.md#open-refunds).
   - If the payment has a `Charge` in state `Pending`, the request ends here, see [Pending Charge](#pending-charge).
   - If the bookings hold a `FAILED` capture booking, see [After a failed capture](#after-a-failed-capture).
3. **Check the easyCredit transaction**: the connector reads the easyCredit transaction.
   - The connector uses the custom field `easyCreditTechnicalTransactionId` of the `Authorization` transaction for this read.
   - If the status is not `AUTHORIZED`, the connector returns `400 TransactionIsNotAuthorized`.
   - If the read fails as in step 2, the connector returns the error.
   - In these cases, the connector adds no `Charge` transaction and captures nothing.
4. **Add a `Charge` transaction**: the connector adds a `Charge` transaction in state `Pending` before it calls easyCredit.
   - An easyCredit notification that arrives early then finds the `Charge`.
   - If a parallel capture request added its `Charge` first, this request returns `204` and does not capture.
5. **Capture the easyCredit transaction**: the connector sends a capture request to easyCredit.
   - The request has the commercetools `paymentId` as `orderId` and the optional `trackingNumber`. It has no amount.
   - easyCredit accepts it (`202`): the connector returns `204`. The `Charge` stays `Pending`.
   - easyCredit answers `409`, because it already has a capture for the transaction: the `Charge` stays `Pending`.
   - After this `409`, the connector returns `204`. The booking of that capture completes the `Charge` (step 2 or 6).
   - easyCredit answers with a `5xx` or a `2xx` other than `202`, is not reachable or does not answer in 10 seconds.
   - In these cases, easyCredit can have booked the capture, so the `Charge` stays `Pending`.
   - easyCredit rejects the capture with another `4xx` (`401`, `403` and `429` included): a new `Charge` becomes `Failure`.
   - A `Charge` whose capture the connector sent again stays `Pending`, because its first capture can have reached easyCredit.
6. **Complete the `Charge`**: easyCredit captures asynchronously.
   - If easyCredit booked the capture, the easyCredit notification sets the `Charge` to `Success`.
   - If the booking failed, the notification sets the `Charge` to `Failure` and writes the error into `easyCreditCaptureError`.
   - With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, a failed booking also sets the `paymentState` of the order to `Failed`.
   - The notification needs the registered notification URL, see [Notification URL](./CommercetoolsFrontendIntegration.md#notification-url).

```mermaid
sequenceDiagram
    participant S as Shop / order flow
    participant C as Connector
    participant CT as commercetools
    participant EC as easyCredit

    S->>C: POST /payments/{id}/capture (Bearer token)
    C->>CT: get payment
    alt Charge Success
        C-->>S: 204 (no-op)
    else
        opt payment has a Charge or open refunds
            C->>EC: GET transaction with bookings
            C->>CT: settle open refunds
        end
        alt Charge Pending
            Note over C,EC: capture booking DONE: Success, 204<br/>FAILED: Failure, 400 CaptureBookingFailed<br/>open: 204<br/>none: send capture again
        else FAILED capture booking read
            C-->>S: 400 CaptureBookingFailed
        else
            C->>EC: GET transaction (must be AUTHORIZED)
            C->>CT: add Charge Pending
            C->>EC: POST capture
            C-->>S: 204 (Charge stays Pending)
        end
    end
    EC-)C: notification
    C->>CT: set Charge Success or Failure from the booking
```

### Pending Charge

A `Charge` can stay `Pending`, for example because the easyCredit notification did not arrive. For such a `Charge`, the capture booking in step 2 decides:

- `DONE`: the `Charge` becomes `Success` and the connector returns `204`.
- `FAILED`: the `Charge` becomes `Failure` and the connector returns `400 CaptureBookingFailed`.
- Still open (`PENDING` or `PROCESSING`): the `Charge` stays `Pending` and the connector returns `204`. This is true for any age of the `Charge`.
- No capture booking: easyCredit did not receive the capture, or easyCredit does not list the booking yet. The connector sends the capture again for the same `Charge` (step 5). There is no time limit. easyCredit accepts one capture for each transaction and answers any further capture with `409`. A repeat therefore cannot capture twice.
- No `bookings` in the easyCredit response: the `Charge` stays `Pending` and the connector returns `204`. easyCredit sends an empty list for a transaction without bookings. This case is therefore not expected.

### Repeated requests

The connector captures a payment only once. If the payment has a `Charge` in state `Success`, the request returns `204` and does not capture again. A repeated request (for example, a shipping event that you send twice) is therefore safe. For a `Charge` in state `Pending`, see [Pending Charge](#pending-charge).

After an error other than `400 CaptureBookingFailed`, you can call again. easyCredit captures a transaction only once, so a repeated call cannot capture it twice.
<br />

## After a failed capture

After easyCredit fails the capture of a payment (a `FAILED` capture booking), the connector sends no more captures. This applies for every reason that easyCredit gives. The easyCredit API allows only one capture for each transaction, see the [easyCredit merchant API definition](https://partner.easycredit-ratenkauf.de/api/merchant/v3/openapi). The connector does not send a further capture, so the easyCredit answer for other failure reasons does not apply.

After the failed capture, commercetools shows this:

- The `Charge` stays in state `Failure`. easyCredit notifications complete only a `Charge` in state `Pending`. A further `FAILED` notification therefore changes nothing.
- Every later capture request returns `400 CaptureBookingFailed`. The connector sends nothing to easyCredit and adds no `Charge`.

For a payment without a `Charge` and without open refunds, the connector does not read the bookings in step 2. This is true even if easyCredit holds a `FAILED` capture booking. An example is a capture of an earlier version that added no `Charge`. The connector then sends the capture. If easyCredit answers `409` (as in the sandbox, see [Test notes](#test-notes)), the new `Charge` stays `Pending` and the connector returns `204`. The next capture request reads the booking, sets the `Charge` to `Failure` and returns `400 CaptureBookingFailed`.

Check the transaction in the easyCredit merchant portal. easyCredit cannot capture an expired transaction, through the API or in the portal. For a capture in the portal, see [Overview](#overview).

If somebody captured the payment outside the connector, you must record the capture manually. Add a `Charge` in state `Success` with the commercetools API (`addTransaction`). Capture requests then return `204` and do not call easyCredit, see [Repeated requests](#repeated-requests). The `Failure` `Charge` stays as it is.
<br />

## Capture error field

The payment custom field `easyCreditCaptureError` (type String) shows the last capture error of the payment. The connector writes the field when a capture of an easyCredit payment fails. This applies to the capture API, to [Capture on shipment state](#capture-on-shipment-state) and to a `FAILED` booking notification. Request errors (`400 InvalidJsonInput`, `401`, `403`, `404`) do not write the field.

The value has the format `<code> (<HTTP status>): <message>`. If the message only repeats the code, the value has no `: <message>`. If easyCredit sent a reason or violation messages, the value also has ` Reason: <reason>` at the end. For an easyCredit error, `<message>` is the easyCredit `title`. For an error that is not a connector error, the value is only the error message. Examples:

```text
TransactionLookupFailed (404): NOT_FOUND Reason: transaction with id <ID> not found
CaptureBookingFailed (400): easyCredit failed the capture of this payment, so no further capture is sent. Check the transaction in the easyCredit merchant portal.
```

- A successful capture call clears the field. If the `Charge` is already `Failure`, the field keeps the error.
- A `Success` notification does not clear the field. Read the field together with the `Charge` state. If the `Charge` is `Success`, the error is old.
- The field is in the payment custom type (`PAYMENT_CUSTOM_TYPE_KEY`, default `easy-credit-payment`). The post-deploy script adds the field to this type.
- If the payment has no custom type, the connector sets this type on the payment.
- If the payment has another custom type without this field, the connector cannot write the field.
- If a write fails, the capture result does not change. The log shows the warning `Could not write the capture error field on the payment`.
<br />

## Capture on shipment state

The setting `CAPTURE_TRIGGER` selects what starts the capture:

| Value | Capture starts when |
| --- | --- |
| `API` (default) | The shop calls `POST /payments/{paymentId}/capture`. |
| `CT_SHIPMENT_STATE` | The `shipmentState` of an order changes to `Shipped`. The capture API stays available. |

With `CT_SHIPMENT_STATE`, the connector registers a commercetools [API Extension](https://docs.commercetools.com/api/projects/api-extensions) on order updates. commercetools calls the connector in the same request that sets `Shipped`. The connector captures the easyCredit payments of the order with the [workflow](#workflow) of the capture API.

### Setup

1. Check that the project has less than 25 API Extensions. commercetools allows at most 25. Otherwise the post-deploy script fails.
2. Create a new connector API client with the current scopes and `manage_extensions`. You cannot add a scope to an existing API client.
3. In the connector configuration, set `CTP_CLIENT_ID`, `CTP_CLIENT_SECRET` and `CTP_SCOPES` of the new client together.
4. Set `CAPTURE_TRIGGER` to `CT_SHIPMENT_STATE`.
5. Redeploy the connector. The post-deploy script registers the API Extension `easycredit-order-shipped-capture`. With `CT_SHIPMENT_STATE`, the post-deploy script fails without `manage_extensions`.
6. Read the extension with `GET /{projectKey}/extensions/key=easycredit-order-shipped-capture`. Check that it exists.

commercetools calls `POST /extensions/order-shipped` of the processor. The `Authorization` header has a secret that the connector derives from `API_PASSWORD`. If `API_PASSWORD` changes, the post-deploy script must complete. Otherwise each `Shipped` update fails, see [Limits](#limits).

<a id="switch-back"></a>**Switch back.** Set `CAPTURE_TRIGGER` to `API` and redeploy. The post-deploy script deletes the extension. An undeploy of the connector also deletes the extension. Keep `manage_extensions` until the extension is deleted:

- With `API` and without this scope, the redeploy does not fail. The extension stays, and each `Shipped` update still calls the connector.
- With `CT_SHIPMENT_STATE` and without this scope, the pre-undeploy script fails, so the extension stays. We did not test if Connect then stops the undeploy.
- If the extension stays, delete it before the undeploy: `DELETE /{projectKey}/extensions/key=easycredit-order-shipped-capture?version=<version>`. Use a token with `manage_extensions`.

### What starts a capture

- Only a change of `shipmentState` to `Shipped` starts a capture. `Partial`, `Delivered` and the other states do not. An order that changes directly to `Delivered` gets no capture.
- An order that was `Shipped` before the switch gets no capture. An order that you create with `shipmentState` `Shipped`, for example in an order import, gets no capture. Capture these orders with the capture API.
- The connector captures each easyCredit payment of the order that has a `Success` `Authorization` transaction. It skips a payment with a `Success` `Charge`. It skips a payment reference whose payment does not exist.
- The `trackingNumber` is the first `trackingData.trackingId` of the last delivery of the order. If the tracking ID has more than 50 characters, the connector sends no tracking number.

### Result of the order update

The connector waits for the capture, but not longer than 7 seconds. Then it answers commercetools. It never refuses the order update, so commercetools saves `Shipped` also after a failed capture. For the exceptions, see [Limits](#limits).

| Capture result | `paymentState` of the order | `Charge` | What to do |
| --- | --- | --- | --- |
| easyCredit accepted the capture. | No change. | `Pending`. The notification completes it. | Nothing. If easyCredit fails the booking later, the notification sets `Failure`, writes `easyCreditCaptureError` and sets `paymentState` to `Failed`. |
| The capture failed within 7 seconds, for example `400 TransactionIsNotAuthorized` or an easyCredit `5xx`. | `Failed`, in the same update. | No `Charge` if a check failed before the capture, for example `TransactionIsNotAuthorized`. `Failure` after an easyCredit `4xx` or `CaptureBookingFailed`. `Pending` after a `5xx`: easyCredit can still book the capture. | Read `easyCreditCaptureError` and the `Charge`. A later `Success` notification does not change `paymentState` or the field. Act on the code as in [Error responses](#error-responses). For a code that allows a retry, call the capture API. |
| The capture still runs after 7 seconds, for example because easyCredit does not answer. The connector waits 10 seconds for easyCredit, so an easyCredit timeout always gives this result. | No change. | No `Charge` if the connector did not add it yet, for example after a timeout of the transaction read. Otherwise `Pending`. | If the capture fails later, only `easyCreditCaptureError` and the log show it. Find these payments as described in [Monitoring](#monitoring). Call the capture API for each one. |

The connector never sets `paymentState` back. After a successful retry, set `paymentState` yourself.

If the processor stops during the capture, the payment can have no `Charge` or a `Pending` `Charge`, and no notification arrives. Find these payments as described in [Monitoring](#monitoring), and call the capture API for them. For a `Pending` `Charge`, the capture API sends the capture again, see [Pending Charge](#pending-charge).

### Monitoring

Check these items every day. The queries are examples. Test them in your project first.

- Payments with an error: `paymentMethodInfo(paymentInterface="easycredit") and custom(fields(easyCreditCaptureError is defined))`. Compare the field with the `Charge` state, see [Capture error field](#capture-error-field).
- Orders with a failed capture: `shipmentState="Shipped" and paymentState="Failed"`.
- Old `Pending` `Charge` transactions: `transactions(type="Charge" and state="Pending") and lastModifiedAt < "<now minus 1 day>"`.
- `Shipped` orders whose easyCredit payment has a `Success` `Authorization` and no `Charge`.

Also send an alert for the log messages `Automatic easyCredit capture failed` and `Automatic easyCredit capture still running, order update answered without waiting`.

### Limits

These limits come from commercetools [API Extensions](https://docs.commercetools.com/api/projects/api-extensions).

- **All orders depend on the connector.** The extension runs for each order that changes to `Shipped`, with any payment method. commercetools waits at most 10 seconds. If the connector does not answer in this time, commercetools refuses the update with `504 ExtensionNoResponse`. The order does not become `Shipped`. Set `Shipped` again.
- **Wrong secret.** If the secret does not match, the connector answers `401 Unauthorized`, and commercetools refuses the update. We expect `502 ExtensionBadResponse`, but we did not test it. This occurs if `API_PASSWORD` changed and the post-deploy script did not complete. Redeploy.
- **Other API Extensions.** Other extensions on order updates run in the same request. If one of them fails, commercetools refuses the update. The connector can already have sent the capture. Then the order is not `Shipped`, but the `Charge` is `Pending`. Set `Shipped` again. The connector does not capture twice, see [Repeated requests](#repeated-requests).
<br />

## Test notes

- Recorded by 2026-11-12: in the easyCredit sandbox, a further capture after a failed capture on an expired transaction got `409 CAPTURE already submitted`. This is the same answer as for a duplicate capture.
