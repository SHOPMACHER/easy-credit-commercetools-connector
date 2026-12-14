# Error codes

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

This page lists each error code that the processor can return to a shop. Use `errors[].code` to select the action of the shop and the text that the shop shows. Do not use `errors[].message` for this, because some messages are in English and some are in German.

For `invalid_token` and `insufficient_scope`, see [Authentication errors](./ErrorResponses.md#authentication-errors).

* [Endpoints](#endpoints)
* [Codes](#codes)

## Endpoints

The column "Endpoints" in [Codes](#codes) uses these names:

| Name | Method and path |
| --- | --- |
| [Get Payment Method](./GetPaymentMethod.md#error-responses) | `GET /payments/payment-method/{cartId}` |
| [Payment type check](./CreateExpressPayment.md#payment-type-check-errors) | `GET /payments/express/payment-method` |
| [Create Payment](./CreatePayment.md#error-responses) | `POST /payments` |
| [Create Express Payment](./CreateExpressPayment.md#error-responses) | `POST /payments/express` |
| [Express Return](./ExpressReturn.md#error-responses) | `POST /payments/express/{paymentId}/return` |
| [Get Payment](./GetPayment.md#error-responses) | `GET /payments/{paymentId}` |
| [Authorize Payment](./AuthorizePayment.md#error-responses) | `POST /payments/{paymentId}/authorize` |
| [Capture Payment](./CapturePayment.md#error-responses) | `POST /payments/{paymentId}/capture` |
| [Refund Payment](./RefundPayment.md#error-responses) | `POST /payments/{paymentId}/refund` |
| [Cancel Payment](./CancelPayment.md#error-responses) | `GET /webhook/{paymentId}/cancel` |
| Health check. This is an operations endpoint. Shop code does not call it. | `GET /operations/health-check` |

## Codes

The column "Shop action" gives the default action. The endpoint pages give the causes of the codes and the state after the call. If an endpoint page gives a different action for a code, use the action of the endpoint page. If an endpoint page has no row for a code, use the action in this table.

"easyCredit status" means that the connector returns the HTTP status that easyCredit sent. "commercetools errors" means the list of errors that commercetools sent, see [commercetools errors](./ErrorResponses.md#commercetools-errors).

| Code | Status | Endpoints | `fields` | Shop action |
| --- | --- | --- | --- | --- |
| `AddressesUnmatched` | `400` | Get Payment Method, Create Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Let the shopper correct the addresses. |
| `InvalidBillingAddress` | `400` | Get Payment Method, Create Payment, Get Payment, Authorize Payment | `webShopId` | Show the message. Let the shopper enter the billing address. |
| `InvalidShippingAddress` | `400` | Get Payment Method, Create Payment, Express Return, Get Payment, Authorize Payment | `webShopId`. Express Return sends no `fields`. | Show the message. Let the shopper enter the shipping address. |
| `InvalidAddress` | `400` | Get Payment Method, Create Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Let the shopper correct the billing address. |
| `InvalidCurrency` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. |
| `PaymentTypeNotAvailable` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Hide the payment method. |
| `InstallmentPaymentExcludedItems` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Let the shopper remove the excluded item. |
| `BillPaymentExcludedItems` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Let the shopper remove the excluded item. |
| `InstallmentPaymentCheckFailed` | `503` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Call again later. Check the `view_product_types` scope and the processor logs. |
| `BillPaymentCheckFailed` | `503` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. Call again later. Check the `view_product_types` scope and the processor logs. |
| `InvalidAmount` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | For installment payment, show the message. For pay by invoice, hide the payment method. |
| `CorporateCustomerNotAllowed` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Show the message. |
| `InvalidPaymentMethod` | `400` | Express Return, Get Payment, Authorize Payment, Capture Payment, Refund Payment, Cancel Payment | None | Do not retry. Send the ID of an easyCredit payment. |
| `InvalidSession` | `400` | Payment type check, Create Express Payment, Express Return | None | Do not retry. Create a session for the cart. |
| `InvalidRedirectUrl` | `400` | Cancel Payment | None | Do not retry. Use only the link that the connector built. |
| `PaymentTransactionMissing` | `400` | Express Return, Get Payment, Authorize Payment | None | Do not retry. Send the ID of a payment that Create Payment or Create Express Payment created. |
| `AuthorizationNotOpen` | `400` | Cancel Payment | None | Do not retry. Check the payment ID. |
| `PaymentNotAuthorized` | `400` | Capture Payment, Refund Payment | None | Wait for the `Success` state of the `Authorization` transaction. Then call again. |
| `RefundTransactionMissing` | `400` | Refund Payment | None | Read the `Refund` transactions of the payment before you send the refund again. |
| `TransactionNotSuccess` | `400` | Create Payment, Create Express Payment | None | Show the message. Let the shopper select a different payment method. |
| `PaymentTypeUnknown` | `502` | Express Return, Get Payment, Authorize Payment | None | Do not call again. Do not continue with this payment. |
| `TransactionNotPreauthorized` | `400` | Express Return, Authorize Payment | None | Read the payment. Then do the action that the endpoint page gives for the state of the payment. |
| `PaymentInProgress` | `400` | Create Payment, Create Express Payment, Cancel Payment | None | Do not start a new payment. See [Payment in progress](./CreatePayment.md#payment-in-progress). |
| `TransactionNotAuthorized` | `400` | Authorize Payment | None | Show an error. Do not offer a new easyCredit payment. Check the transaction in the easyCredit merchant portal. |
| `TransactionIsNotAuthorized` | `400` | Capture Payment | None | Check the transaction in the easyCredit merchant portal. |
| `TransactionIsAuthorized` | `400` | Cancel Payment | None | Do not cancel. If the `Authorization` transaction is `Success`, create the order from this payment. |
| `AmountMismatch` | `400` | Authorize Payment | None | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `AuthorizationTimeout` | `504` | Authorize Payment | None | Call again. |
| `DecisionNotPositive` | `400` | Express Return, Authorize Payment | None | Remove the checkout lock. Send the shopper to the cart to start again. |
| `TransactionExpired` | `400` | Express Return, Authorize Payment | None | Remove the checkout lock. Send the shopper to the cart to start again. |
| `AddressChangedAfterApproval` | `400` | Authorize Payment | None | Send the shopper to the payment step, see [Restart after a failed authorization](./CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). |
| `InvalidRefundAmount` | `400` | Refund Payment | None | Do not retry. Fix the amount. |
| `RefundAmountExceeded` | `400` | Refund Payment | None | Send a lower amount. |
| `RefundsPending` | `400` | Refund Payment | `openRefundCentAmount`, `currencyCode`, `openRefunds` | Send a lower amount. If an open refund fails, you can send the amount again. See [Open refunds](./RefundPayment.md#open-refunds). |
| `ExpressShippingModeNotSupported` | `400` | Payment type check, Create Express Payment, Express Return, Get Payment | `webShopId`. Express Return sends no `fields`. | Do not offer express for this cart. |
| `ExpressNotConfigured` | `503` | Payment type check, Create Express Payment | None | Hide the express button. Redeploy the connector, see [Stored express flag](./CreateExpressPayment.md#stored-express-flag). |
| `ExpressAddressMissing` | `400` | Authorize Payment | None | Call [Express Return](./ExpressReturn.md). Then call authorize again. |
| `ExpressAddressMismatch` | `400` | Authorize Payment | None | Remove the checkout lock. Send the shopper to the cart to start again. |
| `ShippingMethodMissing` | `400` | Create Express Payment | None | Set a shipping method before the shop freezes the cart. |
| `ShippingMethodNotChangeable` | `400` | Express Return | None | Send the shopper to the cart to start the easyCredit payment again. |
| `NoShippingMethod` | `400` | Express Return | None | Send the shopper to the cart to start the easyCredit payment again. |
| `NotExpressPayment` | `400` | Express Return | None | Do not call Express Return for this payment. |
| `AmountIncreaseNotPossible` | `400` | Express Return, Authorize Payment | None | Remove the checkout lock. Send the shopper to the cart to start again. |
| `CaptureFailed` | easyCredit status, `502`, `504` | Capture Payment | `title` and `violations`, if easyCredit sent them | Call again later. |
| `CaptureBookingFailed` | `400` | Capture Payment | `reason`, if easyCredit sent one | Do not retry. See [After a failed capture](./CapturePayment.md#after-a-failed-capture). |
| `IntegrationCheckFailed` | easyCredit status | Health check | `title` and `violations`, if easyCredit sent them | Not for shop code. Check `WEBSHOP_ID`, `API_PASSWORD` and the processor logs. |
| `EasyCreditUnavailable` | `503` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment | `webShopId` | Hide the payment method. Call again after `Retry-After` seconds. |
| `TransactionCreationFailed` | easyCredit status | Create Payment, Create Express Payment | `title` and `violations`, if easyCredit sent them | Show an error. Let the shopper submit the payment method again. |
| `AuthorizationFailed` | easyCredit status, `502`, `504` | Authorize Payment | `title` and `violations`, if easyCredit sent them | If the status is `5xx`, call again. If the status is `4xx`, let the shopper select a different payment method. |
| `TransactionLookupFailed` | easyCredit status. Capture Payment also returns `502` and `504`. | Express Return, Get Payment, Authorize Payment, Capture Payment, Cancel Payment | `title` and `violations`, if easyCredit sent them | Call again later. |
| `TransactionUpdateFailed` | easyCredit `4xx`, `502`, `504` | Express Return, Authorize Payment | `title` and `violations`, if easyCredit sent them | If the status is `408`, `409`, `429`, `502` or `504`, call again. Otherwise send the shopper to the cart to start again. |
| `MerchantTransactionLookupFailed` | easyCredit status, `502`, `504` | Capture Payment | `title` and `violations`, if easyCredit sent them | Call again later. |
| `PaymentNotFound` | `404` | Express Return, Get Payment, Authorize Payment, Capture Payment, Refund Payment, Cancel Payment | commercetools errors, if commercetools sent them | Do not retry. Send the ID of an existing payment. |
| `CartNotFound` | `404` | Get Payment Method, Payment type check, Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment, Cancel Payment | commercetools errors, if commercetools sent them | Do not retry. Send the ID of an existing cart, or use the session of an existing cart. |
| `ConcurrentModification` | `409` | Create Payment, Create Express Payment, Express Return, Get Payment, Authorize Payment, Capture Payment, Refund Payment, Cancel Payment | commercetools errors | Call again. |
| `CommercetoolsError` | commercetools status, or `500` if there is no status | All endpoints | commercetools errors, if commercetools sent them | If the status is `5xx`, call again later. Otherwise show an error with your own text. |
| `RouteNotFound` | `404` | Each path that is not an endpoint of the processor | None | Do not retry. Check the method and the path of the request. |
| `General` | `500` | All endpoints | None | Call again later. If the error occurs again, check the processor logs. |
| `RequiredField` | `400` | Create Payment, Create Express Payment, Refund Payment | `field` | Do not retry. Fix the request. |
| `InvalidField` | `400` | Get Payment Method, Payment type check, Create Payment, Create Express Payment | `field`, `invalidValue`, `allowedValues` | Do not retry. Fix the request. |
| `InvalidJsonInput` | `400` | Create Payment, Create Express Payment, Authorize Payment, Capture Payment, Refund Payment | None | Do not retry. Fix the request. |
