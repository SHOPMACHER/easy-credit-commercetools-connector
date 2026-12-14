# Cancel Payment

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

* [Overview](#overview)
* [Request](#request)
* [Response](#response)
* [Error responses](#error-responses)
* [Side effects](#side-effects)
* [How it works](#how-it-works)
* [Switching to another payment method](#switching-to-another-payment-method)
* [Settle a stuck Pending payment](#settle-a-stuck-pending-payment)
* [Several payments on one order](#several-payments-on-one-order)
* [Already failed attempt](#already-failed-attempt)
* [Cart cleanup](#cart-cleanup)

## Overview

This webhook cancels an easyCredit payment that is not authorized. The connector sets the `Authorization` transaction to `Failure` and [releases the cart](./CommercetoolsFrontendIntegration.md#terms). The webhook has two forms. The browser form is the cancel and denial link that easyCredit opens when the shopper cancels or easyCredit declines. It answers with a redirect to the shop. The server form is a call from the BFF or a server job. It answers with JSON.

| | |
| --- | --- |
| Method and path | `GET /webhook/{paymentId}/cancel` |
| Authentication | None. The browser form needs the signature `sig` that the connector creates. |
| Caller | Browser form: the browser of the shopper, through the cancel and denial links of easyCredit. Server form: the BFF or a server job of the shop. |
| Success | Server form: `200 OK` with JSON. Browser form: `302` redirect to the shop. |

<br />

## Request

The request has no body and no headers that the connector reads.

### Request from your server

```http
GET https://<processor-url>/webhook/{paymentId}/cancel
```

Send this form from your BFF or a server job, for example when the shopper selects a payment method that is not easyCredit. See [Switching to another payment method](#switching-to-another-payment-method). The request has no query parameters. It needs no authentication and no signature.

### Request from the browser

```http
GET https://<processor-url>/webhook/{paymentId}/cancel?redirectUrl=<redirectUrl>&successUrl=<successUrl>&sig=<signature>
```

The connector builds this URL when it creates the payment. The connector sends the URL to easyCredit as the cancel link and the denial link. Do not build this URL yourself.

| Query parameter | Rule |
| --- | --- |
| `redirectUrl` | The `urlCancellation` or the `urlDenial` of the shop, URL-encoded. |
| `successUrl` | The `urlSuccess` of the shop, URL-encoded. |
| `sig` | The hex HMAC-SHA256 of the JSON array `["<paymentId>", "<redirectUrl>", "<successUrl>"]`, with `API_PASSWORD` as the key. The URLs in the array are not URL-encoded. A missing `successUrl` is `null` in the array. |

If the request has a `redirectUrl` without a valid `sig`, the connector returns `400 InvalidRedirectUrl` and does not cancel the payment. Thus the webhook redirects only to the links of its own payment. The signature does not limit the host of these links. To limit the host, set `REDIRECT_ALLOWED_HOSTS`, see [Redirect links](./CreatePayment.md#redirect-links).

<br />

## Response

### Response to the server form

**Status:** `200 OK`

| Field | Meaning |
| --- | --- |
| `paymentId` | The ID of the cancelled payment. |

```json
{
  "paymentId": "c0887a2d-bfbf-4f77-8f3d-fc33fb4c0920"
}
```

The server form returns errors as JSON, see [Error responses](#error-responses).

### Response to the browser form

**Status:** `302`. The `Location` header has the target:

| Outcome | Redirect target |
| --- | --- |
| Cancelled, or already cancelled | `redirectUrl` |
| `400 TransactionIsAuthorized` | `successUrl`. Without `successUrl`, the same target as for any other error. |
| Any other error, also `400 PaymentInProgress` | `redirectUrl` with `error=cancel_failed` in its query. The shop can then show a message. The connector adds this parameter only to an absolute URL. A relative URL stays as it is. The connector logs the error. |

The browser form returns only one error as JSON: `400 InvalidRedirectUrl`.

<br />

## Error responses

For all codes on one page, see [Error codes](./ErrorCodes.md).

These rows apply to the server form. The browser form turns every error except `InvalidRedirectUrl` into a redirect, see [Response to the browser form](#response-to-the-browser-form). The webhook needs no authentication, so it does not return `401` or `403`.

| Status | Code | Cause | After the call | Shop action |
| --- | --- | --- | --- | --- |
| `400` | `InvalidRedirectUrl` | The request has a `redirectUrl` without a valid `sig`. | No change. | Do not retry. Use only the link that the connector built. |
| `400` | `InvalidPaymentMethod` | The payment is not an easyCredit payment. | No change. | Do not retry. Check the payment ID. |
| `400` | `AuthorizationNotOpen` | The payment has no `Authorization` transaction in the state `Initial` or `Pending` with an `interactionId`. | No change. | Do not retry. Check the payment ID. |
| `400` | `TransactionIsAuthorized` | The `Authorization` transaction is `Success`, or easyCredit reports `AUTHORIZED`. | No change. | Do not cancel. If the transaction is `Success`, create the order from this payment. Otherwise see `PaymentInProgress` in [Create Payment](./CreatePayment.md#error-response-400). |
| `400` | `PaymentInProgress` | The `Authorization` transaction is `Pending`, and easyCredit does not report `DECLINED` or `EXPIRED`. Or a concurrent authorization set `Pending`. See [Pending transaction](#pending-transaction). | No change. | Wait for the result, see [Timeout handling](./AuthorizePayment.md#timeout-handling). If the payment stays `Pending`, see [Settle a stuck Pending payment](#settle-a-stuck-pending-payment). |
| `404` | `PaymentNotFound` | The payment does not exist. | No change. | Do not retry. Check the payment ID. |
| `404` | `PaymentNotFound` | The connector set the transaction to `Failure`. Then the connector could not read a different payment on the cart, because that payment does not exist. | `Failure`. The cart is not released. | Do not retry. Check the payments of the cart in commercetools. |
| `404` | `CartNotFound` | The connector set the transaction to `Failure`. Then the connector could not release the cart, because the cart does not exist. | `Failure`. | No action. The payment is cancelled. |
| `409` | `ConcurrentModification` | Concurrent writes changed the payment two times during the call. | No change. | Call again. |
| easyCredit status | `TransactionLookupFailed` | The status lookup at easyCredit failed, see [Workflow](#workflow), step 5. | No change. | Call again later. |
| `500` | `General` | The connector could not reach easyCredit, or got another error that it does not expect. See [Rules for the shop](./ErrorResponses.md#rules-for-the-shop). | No change. | Call again later. |
| commercetools status | `ConcurrentModification` or `CommercetoolsError`, see [commercetools errors](./ErrorResponses.md#commercetools-errors) | The connector set the transaction to `Failure`, but the cart update failed. | `Failure`. The cart is not released. | Call again. The repeated call releases the cart, see [Already failed attempt](#already-failed-attempt). |

<br />

## Side effects

After a successful cancellation, the connector sets the `Authorization` transaction to `Failure`. Then the connector releases the cart, see [Cart cleanup](#cart-cleanup).

<details>
  <summary>Example of the payment after a successful cancellation</summary>

```json
{
    "id": "c0887a2d-bfbf-4f77-8f3d-fc33fb4c0920",
    "version": 8,
    "amountPlanned": {
        "type": "centPrecision",
        "currencyCode": "EUR",
        "centAmount": 1604,
        "fractionDigits": 2
    },
    "paymentMethodInfo": {
        "paymentInterface": "easycredit",
        "method": "easycredit",
        "name": {
            "de": "easyCredit Ratenkauf"
        }
    },
    "transactions": [
        {
            "id": "869ea4f0-b9f6-4006-bf04-d8306b5c1234",
            "type": "Authorization",
            "interactionId": "<interactionId>",
            "amount": {
                "type": "centPrecision",
                "currencyCode": "EUR",
                "centAmount": 1604,
                "fractionDigits": 2
            },
            "state": "Failure"
        }
    ],
    "interfaceInteractions": []
}
```

</details>

<br />

## How it works

<a id="conditions"></a>
### Workflow

1. The connector reads the payment and checks that the payment is an easyCredit payment.
2. If the `Authorization` transaction is `Failure`, the connector answers like a successful cancel. See [Already failed attempt](#already-failed-attempt).
3. If the `Authorization` transaction is `Success`, the connector returns `400 TransactionIsAuthorized`.
4. The connector gets the `Initial` or `Pending` `Authorization` transaction with an `interactionId`.
5. The connector reads the status of the easyCredit transaction from easyCredit:
   - `AUTHORIZED`: the connector returns `400 TransactionIsAuthorized`.
   - easyCredit no longer finds an `Initial` transaction: the connector continues. This includes `404`, `410` and an [expired](./CreatePayment.md#switching-in-the-shop-checkout) transaction.
   - Any other lookup error: the connector returns the error and changes nothing.
6. For a `Pending` transaction, the connector continues only for `DECLINED` or `EXPIRED`. See [Pending transaction](#pending-transaction).
7. The connector sets the transaction to `Failure` only if its state did not change after step 1.
8. The connector releases the cart, see [Cart cleanup](#cart-cleanup).

The check in step 7 has this effect: a concurrent authorization never ends in `Failure`. If the state changed during the call, the answer depends on the new state:

- `Pending`: the connector returns `400 PaymentInProgress` and changes nothing.
- `Success`: the connector returns `400 TransactionIsAuthorized` and changes nothing.
- `Failure` (a concurrent cancel or a decline callback): the connector releases the cart and returns success.

`paymentMethodInfo.paymentInterface` must be `easycredit`. The comparison is not case-sensitive, so `EasyCredit` also matches. The connector writes `easycredit`.

### Pending transaction

`Pending` means that the connector already sent the authorization request to easyCredit, see [Authorize Payment](./AuthorizePayment.md). easyCredit can still authorize the payment. easyCredit has no cancel operation for this case, because its cancellation endpoint is only for Direct Sales shops. Thus the connector cancels a `Pending` transaction only if easyCredit reports a final status:

- `DECLINED` or `EXPIRED`: easyCredit cannot authorize the payment anymore. The connector cancels the payment and releases the cart.
- `AUTHORIZED`: the connector returns `400 TransactionIsAuthorized`.
- Any other status, or easyCredit no longer finds the transaction (`404` or `410`): the connector returns `400 PaymentInProgress`. It does not change the payment or the cart. The authorization callback or [Authorize Payment](./AuthorizePayment.md) sets the final state. If the payment stays `Pending`, see [Settle a stuck Pending payment](#settle-a-stuck-pending-payment).

<br />

## Switching to another payment method

The connector cannot see when a shopper selects a payment method that is not easyCredit in the shop checkout. In this case, we recommend that the shop calls the [server form](#request-from-your-server) of this webhook for the open easyCredit payment of the cart. This applies if its `Authorization` transaction is `Initial`. The connector does not freeze the cart before the authorization, see [Create Payment](./CreatePayment.md#cart-freeze). The checkout therefore also works without the call.

Without the call, the old easyCredit payment stays `Initial` on the cart and goes into the order. An express placeholder also stays on the cart. The call sets the `Authorization` transaction to `Failure` and releases the cart.

If the transaction is `Pending` or `Success`, do not call this webhook. The webhook refuses the cancel with `400 PaymentInProgress` or `400 TransactionIsAuthorized`. The shopper must not switch the payment method for this cart. Wait until the attempt is decided, see [Timeout handling](./AuthorizePayment.md#timeout-handling), or let the [order recovery job](./CommercetoolsFrontendIntegration.md#order-recovery-job) complete it. If the attempt stays `Pending`, see [Settle a stuck Pending payment](#settle-a-stuck-pending-payment).

If the shopper switches to easyCredit again (installment or pay by invoice), you do not need to call the webhook. [Create Payment](./CreatePayment.md#switching-in-the-shop-checkout) discards the stale attempt itself. Create Payment refuses a `Pending` attempt with `400 PaymentInProgress`. The webhook also refuses a `Pending` attempt. Wait for the order recovery job.

If easyCredit no longer finds an `Initial` transaction because it expired (see [expiry](./CreatePayment.md#switching-in-the-shop-checkout)), the connector still cancels the payment. easyCredit cannot authorize an expired transaction.

The call is idempotent. If the `Authorization` transaction is already `Failure`, the connector does not change the payment. The webhook still responds with success or the redirect. This occurs, for example, when the shopper opens the cancel link again through the browser history.

After the cancellation, the connector releases the cart, see [Cart cleanup](#cart-cleanup). A new checkout discards older `Initial` easyCredit payments on the cart, see [Create Payment](./CreatePayment.md#switching-in-the-shop-checkout). Create Payment refuses the checkout while an easyCredit payment on the cart is `Pending` or authorized at easyCredit.

<br />

## Settle a stuck Pending payment

A `Pending` payment can stay `Pending`. For example, easyCredit no longer finds the transaction, or the status lookup returns an error. Then the cart stays frozen, and Create Payment refuses new attempts with `400 PaymentInProgress`. Do these steps:

1. Call [Authorize Payment](./AuthorizePayment.md) with `{ "waitForAuthorization": true }`.
   - If easyCredit reports `AUTHORIZED`, the call sets `Success`.
   - If easyCredit reports `DECLINED` or `EXPIRED`, the call sets `Failure` and unfreezes the cart.
2. If the payment is still `Pending`, examine the transaction in the easyCredit merchant portal.
3. If the portal shows the transaction as authorized, do not change the payment. Create the order, or settle the payment manually in the portal.
4. If the portal shows that the transaction is not authorized, use the commercetools API:
   1. Set the `Authorization` transaction to `Failure` with the update action `changeTransactionState`. Use the `id` of the commercetools transaction as `transactionId`, not the `interactionId`.
   2. If no other easyCredit payment of the cart is `Initial`, `Pending` or `Success`, unfreeze the cart with `unfreezeCart`.

<br />

## Several payments on one order

A cancelled attempt stays on the cart and on the order with a `Failure` transaction. To find the payment that the shopper used, see [Find the used payment](./CommercetoolsFrontendIntegration.md#find-the-used-payment).

<br />

## Already failed attempt

A `Failure` transaction means that the attempt is already over. For example, a newer attempt for the same cart discarded it: the shopper clicked the express button again while the first easyCredit page was still open in another tab. Or an earlier cancel set `Failure` but could not release the cart. The webhook does not change the transaction and answers like a successful cancel: `302` to a signed `redirectUrl`, or `200` without it.

The webhook releases the cart as in [Cart cleanup](#cart-cleanup). A payment that a newer attempt discarded is no longer on a cart, so nothing changes. If the release fails, the webhook logs the failure and gives the same answer. A repeated cancel can then release the cart.

<br />

## Cart cleanup

To release the cart, the connector puts the cart back to its state before the attempt. It does this in one cart update:

- If the cart is `Frozen`, the connector unfreezes it.
- If the express placeholder address of the attempt is still on the cart, the connector removes it. The placeholder holds only the country `DE`. See [Placeholder address](./CreateExpressPayment.md#placeholder-address).
- The connector removes a shipping method that is set on the placeholder. commercetools does not remove a shipping address while a shipping method is set. If the cart had no address before the express click, the shopper can only have set this method on the placeholder.
- The connector removes the shipping method that it set for an express attempt, at the create call or at the [express return](./ExpressReturn.md). This also applies to a cart that had a shipping address before the express click. The payment records this method in `easyCreditExpressShippingMethod`, see [Stored express flag](./CreateExpressPayment.md#stored-express-flag).

The cart keeps these values:

- A shipping method that the shopper selected later on a real address, for example on the confirm page.
- A shipping method that the cart had before the express click, if the express return kept it. A method that the express return set in place of the old one counts as set by the connector.
- The shipping address, if it no longer holds only the country. The express return or the shop replaced the placeholder.
- The shipping address, if the shop set it before the express click.

If another easyCredit payment of the cart is `Initial`, `Pending` or `Success`, the connector does not release the cart. An open attempt can still need the placeholder. A `Pending` or authorized attempt needs the frozen cart for its order.
