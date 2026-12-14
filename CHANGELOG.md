# Changelog

This file lists the notable changes to the easyCredit commercetools connector (processor and enabler). The changelog starts with release `1.1.0`. It does not list earlier changes.

## [1.2.0] - YYYY-MM-DD

This release adds express checkout. The shopper starts installment payment or pay by invoice from the product page or the cart. The shopper enters customer data and address on the easyCredit page. The release also adds widget visibility per page and merchant amount limits. It moves the cart freeze from payment creation to authorization. At authorization, the connector also checks that the cart address did not change. Optionally, the connector captures the payment when the order changes to `Shipped`.

Install these parts:

- **Processor and enabler `1.2.0`, deployed from the same build.** The processor and the enabler are two applications of one connector deployment.
- **Runtime enabler:** Load the enabler from the asset URL of the deployed connector. See [Load the enabler](docs/CommercetoolsFrontendIntegration.md#load-the-enabler).
- **TypeScript types:** Add the npm package `@shopmacher/easy-credit-commercetools-component@^1.2.0` as a development dependency. Use the package only in `import type` lines. Earlier versions do not have the express button types.

### Breaking changes in 1.2.0

Each item says who must act. The steps are in [Upgrade to 1.2.0](#upgrade-to-120).

- **All shops: the transaction custom type needs three new fields before the deploy.** Authorize Payment writes `easyCreditCartFrozen` and `easyCreditAuthorizationSent`. Create Payment writes `easyCreditAddressHash` for the regular checkout. Without these fields, these calls fail. The post-deploy script adds the fields, but only after the deployment of the new version. Add the fields before the deploy, see [Details for 1.2.0](#details-for-120).
- **All shops: authorize can refuse a changed cart.** Authorization now checks the cart again for every payment type, also for installment payment. The check covers amount, line items, excluded items, addresses, currency and the private person. If the cart changed after the easyCredit page, authorization fails with `400`, for example `AmountMismatch`. If the billing or shipping address of a regular payment changed, the error is `AddressChangedAfterApproval`. The transaction is `Failure`.

  Do not create the order, and let the shopper start again, see [Restart after a failed authorization](docs/CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). For the other authorize errors, see [Authorize Payment](docs/AuthorizePayment.md#error-responses).
- **Shops that let the shopper change the address after Create Payment: these orders now fail.** An example is a review page after the easyCredit page. Authorization refuses the order with `400 AddressChangedAfterApproval`. Before, the connector authorized the payment with an address that easyCredit did not approve. Let the shopper change the address only before Create Payment, see [Lock the address](docs/CommercetoolsFrontendIntegration.md#lock-the-address).
- **All shops with a back office or BFF that calls capture or refund: a missing scope returns `403`.** A valid token without `manage_payments`, `manage_checkout_payment_intents` or `manage_project` now gets `403 insufficient_scope`, not `401 invalid_token`. Handle both. The 1.1.0 notes that say "`401 invalid_token` means a missing scope" no longer apply.
- **All shops: an invalid setting stops the connector.** `EXPRESS_BUTTON_ENABLED` must be `0` or `1`. `EXPRESS_BUTTON_VISIBILITY` must be `PDP_AND_CART`, `PDP` or `CART`. Another value stops the processor, also for shops without express and for the regular checkout. If you do not use express, leave both settings unset. An invalid value of the new settings `WIDGET_VISIBILITY`, `CAPTURE_TRIGGER` or `REDIRECT_ALLOWED_HOSTS` also stops the processor. Check each value before you set it. See [Invalid settings](processor/README.md#invalid-settings).
- **Shops that select an action by error code: codes changed.** Before, some codes covered conditions that need different shop actions. These codes are now split. Each code now has a constant value. The HTTP statuses do not change. These codes changed:

  | Old | New | Endpoints |
  | --- | --- | --- |
  | `InvalidRefundAmount` for an amount that is too high | `RefundAmountExceeded`, `RefundsPending` | Refund Payment |
  | `InvalidPaymentTransaction` | `PaymentTransactionMissing` | Authorize Payment, Get Payment |
  | `InvalidPaymentTransaction` | `AuthorizationNotOpen` | Cancel Payment |
  | `InvalidPaymentTransaction` | `PaymentNotAuthorized` | Capture Payment, Refund Payment |
  | `InvalidPaymentTransaction` | `RefundTransactionMissing` | Refund Payment |
  | The commercetools status as a number, for example `404` or `409` | `PaymentNotFound`, `CartNotFound`, `ConcurrentModification`, `CommercetoolsError` | All endpoints |
  | The easyCredit `title`, or `Unknown Error` | One code for each easyCredit request: `TransactionCreationFailed`, `TransactionLookupFailed`, `MerchantTransactionLookupFailed`, `AuthorizationFailed`, `CaptureFailed`, `IntegrationCheckFailed` (health check, `GET /operations/health-check`) | All endpoints that call easyCredit |
  | `CaptureFailed` for a lookup that failed on the network | `TransactionLookupFailed`, `MerchantTransactionLookupFailed` | Capture Payment |
  | The Fastify default body for an unknown path | `RouteNotFound` | Each path that is not an endpoint |

  For an easyCredit error, `fields` is now an object with `title` and `violations`. Before, `fields` was the list of `violations`. `RefundsPending` has `fields.openRefundCentAmount` and `fields.currencyCode` in addition to `fields.openRefunds`. For all codes, see [Error codes](docs/ErrorCodes.md).
- **Shops that read cart update errors: the commercetools message is gone.** A failed cart update returns only `code` and `field` for each error. The commercetools message can quote the data of the shopper, so the connector removes the message.
- **TypeScript shops that use the widget: `mount()` returns `Promise<boolean>`.** Before, the method returned `Promise<void>`. Code that only awaits the promise does not change. The promise resolves `true` when the widget has rendered, or 5 seconds after the component added the widget without a render. In the second case, the widget still shows when the easyCredit script arrives later. The promise resolves `false` when no widget shows.
- **Shops with Business Units or a company field, and shops that match the error message text: installment payment is for private persons only.** Like pay by invoice, installment payment now refuses a cart with a Business Unit or a `company` in the billing or a shipping address. Get Payment Method, Create Payment, Create Express Payment and Authorize Payment return `400 CorporateCustomerNotAllowed`. The express installment button is hidden for such a cart. Get Payment and the express return end the attempt when the shopper switches to installment on the easyCredit page, or returns from it, with such a cart. The checkout component shows the message in an alert. The message is now `Die Zahlung mit easyCredit ist nur für Privatpersonen möglich.` for both payment types. If your shop matches the old message text, match the code instead. See [Payment type availability](docs/GetPaymentMethod.md#payment-type-availability).
- **Shops with only pay by invoice (`INSTALLMENT_PAYMENT_ENABLED=0`): no payment type switch.** `paymentSwitchPossible` is `true` only when both payment types are on. If `INSTALLMENT_PAYMENT_ENABLED=0`, easyCredit no longer offers the switch to installment payment.

### Upgrade to 1.2.0

#### From 1.1.0

Do the steps in this order. Each item has a label: **All shops**, **Optional** or a group of shops.

1. **Before the deploy.** Do these steps before the deploy of the connector. These changes also work with 1.1.0.
   1. **All shops. Transaction fields.** Add `easyCreditCartFrozen`, `easyCreditAuthorizationSent` and `easyCreditAddressHash` to the transaction custom type. See [Details for 1.2.0](#details-for-120).
   2. **All shops. Payment custom type key.** Check the key of the payment custom type. The key must be free, or its type must include `payment` in `resourceTypeIds`. See [Details for 1.2.0](#details-for-120). The post-deploy script creates the payment custom type in every shop, also without express.
   3. **All shops. Authorize errors.** If authorize refuses a changed cart, follow [Restart after a failed authorization](docs/CommercetoolsFrontendIntegration.md#restart-after-a-failed-authorization). See [Breaking changes in 1.2.0](#breaking-changes-in-120). Your shop can let the shopper change the address after Create Payment, for example on a review page. Then make the address read-only from Create Payment on. See [Lock the address](docs/CommercetoolsFrontendIntegration.md#lock-the-address). Without this change, these orders fail after the deploy.
   4. **All shops. Capture and refund errors.** If your back office or BFF handles `401` from capture or refund, also handle `403 insufficient_scope`.
   5. **Shops that select an action by error code. Error codes.** Make your shop code accept the old and the new codes of [Breaking changes in 1.2.0](#breaking-changes-in-120). Your current shop code runs against 1.2.0 until the shop deploy in step 4. After step 4, you can remove the old codes. If your shop reads the `fields` of easyCredit errors, accept the old and the new format. See [Error codes](docs/ErrorCodes.md).
   6. **All shops. Express settings.** If `EXPRESS_BUTTON_ENABLED` or `EXPRESS_BUTTON_VISIBILITY` is set, check its value. If you do not use express, leave both settings unset.
   7. **Optional. Scopes.** To send the account creation date of logged-in customers, create a new connector API client. Give it the current scopes and `view_customers`. Then change `CTP_CLIENT_ID`, `CTP_CLIENT_SECRET` and `CTP_SCOPES` together. If `CTP_SCOPES` names a scope that the client does not have, the connector gets no token. Then every call fails. Express payments then send this date. See [Create Express Payment](docs/CreateExpressPayment.md). The connector API client needs no other new scope. Express gets the shipping methods that match the cart, and the required scope `manage_orders` covers this. Only capture on shipment state needs a new scope, see step 3.5.
   8. **All shops. Select the deploy time.** Deploy at a time with few checkouts, as for 1.1.0.
2. **Deploy the processor and the enabler together.** Deploy release `1.2.0` to the existing deployment. Use the procedure of step 2 of the 1.1.0 [upgrade checklist](#upgrade-checklist). Use [Redeploy](https://docs.commercetools.com/connect/deployments#redeploy) with `updateConnector: true`. Do not set `skipScripts` to `true`.

   For an organization connector, first set the release tag of 1.2.0 with Set Repository. Send the stored `repository.url` without a change, and change only `tag`. Then publish the connector again.

   Redeploy uses the latest published state of the connector. This state can be a later release. So before you redeploy, read the connector with [Get Connector](https://docs.commercetools.com/connect/connectors). Check that `repository.tag` is the tag of release 1.2.0. Record the go-live time as the upgrade checklist describes.
3. **After the deploy.**
   1. **All shops. Version.** Check that `connector.repository.tag` of Get Deployment is the tag of release 1.2.0.
   2. **All shops. Custom types.** Read the transaction custom type. Check that the type has all six fields of [Details for 1.2.0](#details-for-120). Do not rely on the deployment status.
   3. **All shops. Payment custom type.** Read the payment custom type (`PAYMENT_CUSTOM_TYPE_KEY`, default `easy-credit-payment`). Check that the type exists and includes `payment` in `resourceTypeIds`. Check that the type has `easyCreditExpress`, `easyCreditExpressPlaceholderAddress`, `easyCreditExpressShippingMethod` and `easyCreditCaptureError`. If an express field is missing, the express endpoints return `503 ExpressNotConfigured`. If `easyCreditCaptureError` is missing, the connector cannot record capture errors, see [Capture error field](docs/CapturePayment.md#capture-error-field).
   4. **All shops. Connector URLs.** Check that your shop uses the processor URL and the asset URL of the deployment. See [Connector deployment](docs/CommercetoolsFrontendIntegration.md#connector-deployment).
   5. **Optional. Capture on shipment state.** To capture when an order changes to `Shipped`, do the [setup](docs/CapturePayment.md#setup). The setup needs a new API client with `manage_extensions`. Read the [limits](docs/CapturePayment.md#limits) first: each `Shipped` update then depends on the connector.
4. **Deploy the shop code.** Deploy the shop code after the deploy of the connector. Until the connector deploy, the asset URL serves the 1.1.0 enabler. Between the connector deploy and the shop deploy, your 1.1.0 shop code runs against the 1.2.0 connector. Step 1 prepares the shop code for this. The express button stays hidden while `EXPRESS_BUTTON_ENABLED` is not `1`.
   1. **All shops. Types.** Update the development dependency `@shopmacher/easy-credit-commercetools-component` to `^1.2.0`.
   2. **All shops that use the widget.** You can remove code that clears the container or waits for the easyCredit component. `mount()` now resolves `true` or `false`. See [Widget component](docs/WebComponents.md#widget-component).
   3. **Optional. Express checkout.** Add the express button and the express return, see [Express checkout](docs/CommercetoolsFrontendIntegration.md#express-checkout). Then set `EXPRESS_BUTTON_ENABLED=1`.
   4. **Optional. Widget visibility.** Set `WIDGET_VISIBILITY` to show the widget only on the product page or only in the cart. If your cart route is not `/cart` or `/checkout`, pass `placement`. See [Placement](docs/WebComponents.md#placement).
   5. **Optional. Redirect hosts.** Set `REDIRECT_ALLOWED_HOSTS` to the hosts of your shop. We recommend this setting for production. See [Redirect links](docs/CreatePayment.md#redirect-links).
   6. **Optional. Amount limits.** Set `*_MIN_AMOUNT` and `*_MAX_AMOUNT` to narrow the easyCredit limits, see [Merchant amount limits](docs/GetPaymentMethod.md#merchant-amount-limits).
5. **In-flight payments.** If a payment started before the deploy, 1.1.0 froze its cart at payment creation. 1.2.0 did not set this freeze, so 1.2.0 treats it as a freeze of your shop. For such a cart, these events have these results:

   - **Authorize succeeds.** The cart stays frozen for the order.
   - **Authorize [ends the attempt](docs/AuthorizePayment.md#ends-the-attempt), or easyCredit declines the payment.** This includes an installment payment for a cart with a Business Unit or a company, see [Breaking changes in 1.2.0](#breaking-changes-in-120). The CT transaction becomes `Failure`, and the connector unfreezes the cart, as for every cart. The exception is a cart with another easyCredit payment that is `Initial`, `Pending` or `Success`.
   - **Authorize [keeps the attempt](docs/AuthorizePayment.md#keeps-the-attempt).** The cart stays frozen. A retry can succeed.
   - **The shopper starts a new easyCredit payment for the cart.** The connector sets the old CT transaction to `Failure`, but the cart stays frozen.
   - **Your shop calls the cancel webhook.** The connector [releases the cart](docs/CancelPayment.md#cart-cleanup).
   - **None of these events occurs**, for example because the shopper left the easyCredit page. The cart stays frozen with an `Initial` payment. The second run of step 5.2 releases the cart.

   Payments from before the deploy have no address hash, so authorize does not check their address.
   1. **All shops.** Keep the server call of the cancel webhook. Your shop sends this request when the shopper selects a payment method that is not easyCredit. See [Request from your server](docs/CancelPayment.md#request-from-your-server).
   2. **All shops.** Unfreeze the carts that stay frozen. Do this once 30 minutes after the go-live time. Do it again one day later. See [Details for 1.2.0](#details-for-120).
6. **Rollback to 1.1.0.** This text is guidance only. We did not test the rollback. Test it in a test project first.
   - Roll back the shop code together with the connector. The 1.1.0 enabler has no express button.
   - If an express payment is not authorized, nobody can complete it after the rollback. The reason is that 1.1.0 has no express return endpoint. The cart of this payment keeps the placeholder address `{ "country": "DE" }` and the shipping method that the connector set. Remove the address and the shipping method through the commercetools API, or ask the shopper to start again.
   - If 1.2.0 froze a cart at authorization, the cart stays frozen until the cancel webhook releases it.
   - If 1.2.0 created a payment and did not authorize it, the payment fails at authorize with `400 AmountMismatch` after the rollback. The reason is that 1.1.0 authorizes only a frozen cart, and 1.2.0 does not freeze the cart at payment creation. Ask these shoppers to start the payment again. Roll back at a time with few checkouts.
   - If you roll back, the new custom fields stay. 1.1.0 ignores these fields.
   - With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`: before the rollback, set `CAPTURE_TRIGGER` to `API` and redeploy 1.2.0, see [Switch back](docs/CapturePayment.md#switch-back). A redeploy of 1.1.0 does not delete the API Extension. 1.1.0 has no endpoint for this extension, so each `Shipped` update then fails.

#### From 1.0.x

Deploy 1.2.0 directly, without a deploy of 1.1.0 first. Do the steps of the 1.1.0 [upgrade checklist](#upgrade-checklist) and of [From 1.1.0](#from-110) in this order:

1. **Before the deploy.** Do steps 1.1 to 1.8 of the 1.1.0 checklist. Then do steps 1.1 to 1.7 of [From 1.1.0](#from-110).

   In 1.1.0 step 1.1, a token without the scope gets `403 insufficient_scope`, not `401 invalid_token`. Add each field of the table in [Details for 1.2.0](#details-for-120) that your type does not have. For a 1.0.x type, these are `easyCreditInterest`, `easyCreditTotalValue` and the three fields of 1.2.0. In 1.1.0 step 1.8, `paymentSwitchPossible` is now `true` only when both payment types are on. See [Breaking changes in 1.2.0](#breaking-changes-in-120).

   Then select the deploy time (1.1.0 step 1.9).
2. **Deploy 1.2.0** as in step 2 of [From 1.1.0](#from-110). Record the go-live time. The [order recovery job](docs/CommercetoolsFrontendIntegration.md#order-recovery-job) uses this time as its lower time limit.
3. **After the deploy.** Do steps 3.1 to 3.5 of [From 1.1.0](#from-110). The type check there covers the interest fields of 1.1.0 step 3.2. Then do steps 3.4 to 3.7 of the 1.1.0 checklist. In 1.1.0 step 3.5, a token without the scope gets `403 insufficient_scope`, not `401 invalid_token`.
4. **Deploy the shop code.** Do the steps of 1.1.0 step 4 first. Then do the steps of step 4 of [From 1.1.0](#from-110). Until the deploy, the asset URL serves the 1.0.x enabler, as 1.1.0 step 4 describes.
5. **In-flight payments.** Do 1.1.0 step 5 and step 5 of [From 1.1.0](#from-110). 1.0.x also froze the cart at payment creation.
6. **Rollback.** Use the 1.1.0 rollback notes (1.1.0 step 6) and the express and capture items of step 6 of [From 1.1.0](#from-110). The rollback goes to 1.0.x. 1.0.x does not check the cart at authorize. For a payment that 1.2.0 created and did not authorize, authorize uses the amount of the easyCredit page. This is also true if the shopper changed the cart after that page. Check the orders of these payments against the amount in the easyCredit merchant portal.

#### Details for 1.2.0

- **Transaction custom type.** Use the type with the key `TRANSACTION_CUSTOM_TYPE_KEY` (default `easy-credit-technical-transaction-id`). 1.2.0 needs these fields in this type:

  | Field | Type | Since |
  | --- | --- | --- |
  | `easyCreditTechnicalTransactionId` | `String` | 1.0.x |
  | `easyCreditInterest` | `Number` | 1.1.0 |
  | `easyCreditTotalValue` | `Number` | 1.1.0 |
  | `easyCreditCartFrozen` | `Boolean` | 1.2.0 |
  | `easyCreditAuthorizationSent` | `Boolean` | 1.2.0 |
  | `easyCreditAddressHash` | `String` | 1.2.0 |

  Read the type first and note its `version`. Send one `addFieldDefinition` action for each missing field, because commercetools refuses a field that exists. In the request, remove the actions for the fields that the type has. The request needs the `manage_types` scope and works with every earlier release. Replace `<region>`, `<projectKey>`, `<TRANSACTION_CUSTOM_TYPE_KEY>`, `<token>` and the version:

  ```sh
  curl -X POST 'https://api.<region>.commercetools.com/<projectKey>/types/key=<TRANSACTION_CUSTOM_TYPE_KEY>' \
    -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
    -d '{
      "version": <version of the type>,
      "actions": [
        { "action": "addFieldDefinition", "fieldDefinition": { "name": "easyCreditCartFrozen", "label": { "en": "EasyCredit Cart Frozen By Connector" }, "required": false, "type": { "name": "Boolean" } } },
        { "action": "addFieldDefinition", "fieldDefinition": { "name": "easyCreditAuthorizationSent", "label": { "en": "EasyCredit Authorization Sent" }, "required": false, "type": { "name": "Boolean" } } },
        { "action": "addFieldDefinition", "fieldDefinition": { "name": "easyCreditAddressHash", "label": { "en": "EasyCredit Address Hash" }, "required": false, "type": { "name": "String" }, "inputHint": "SingleLine" } }
      ]
    }'
  ```

  For a 1.0.x type, also add these two actions to the `actions` array of the request above. Put a comma after the action that comes before them. The post-deploy script then finds these fields and does not add them again.

  ```json
  { "action": "addFieldDefinition", "fieldDefinition": { "name": "easyCreditInterest", "label": { "en": "EasyCredit Interest" }, "required": false, "type": { "name": "Number" } } },
  { "action": "addFieldDefinition", "fieldDefinition": { "name": "easyCreditTotalValue", "label": { "en": "EasyCredit Total Value" }, "required": false, "type": { "name": "Number" } } }
  ```
- **Payment custom type, all shops.** Before the deploy, read `GET https://api.<region>.commercetools.com/<projectKey>/types/key=<PAYMENT_CUSTOM_TYPE_KEY>`. A `404` means that the key is free. If the type exists and includes `payment` in `resourceTypeIds`, the script adds the missing fields. The post-deploy script creates the payment custom type or adds its fields in every shop. The script uses the key `PAYMENT_CUSTOM_TYPE_KEY` (default `easy-credit-payment`). Express payments use the type for their flags. An easyCredit payment without a custom type gets the type after a failed capture, for the field `easyCreditCaptureError`.

  If a type with this key exists and its `resourceTypeIds` do not include `payment`, the script fails at this type. At that point, the script has already updated the transaction custom type. The regular checkout still works, but the express endpoints return `503 ExpressNotConfigured`. The connector cannot write `easyCreditCaptureError`. The script also stops before it registers or deletes the API Extension of capture on shipment state. In this case, after the deploy, set `PAYMENT_CUSTOM_TYPE_KEY` to an unused key in the configuration of the installed connector. See [Manage installed Connectors](https://docs.commercetools.com/merchant-center/connect#manage-installed-connectors). Then check the type as in step 3.3 of [From 1.1.0](#from-110).
- **Unfreeze the carts that stay frozen.** Query the frozen carts that were created before the go-live time, together with their payments:

  ```sh
  curl -G -g 'https://api.<region>.commercetools.com/<projectKey>/carts' \
    -H 'Authorization: Bearer <token>' \
    --data-urlencode 'where=cartState="Frozen" and createdAt < "<go-live time>" and createdAt > "<go-live time minus 30 days>"' \
    --data-urlencode 'expand=paymentInfo.payments[*]' \
    --data-urlencode 'limit=500'
  ```

  Write the times in ISO 8601, for example `2026-12-10T08:00:00.000Z`. The token needs `view_orders` or `manage_orders`. If the result has 500 carts, query again with `offset=500`.

  30 days is an example value. Select the carts that have an easyCredit payment (`paymentMethodInfo.paymentInterface` `easycredit`, case-insensitive) and no easyCredit payment whose `Authorization` transaction is `Initial`, `Pending` or `Success`. Skip carts that your shop froze for its own reasons, for example carts that your shop marks with its own custom field. For each remaining cart, call the cancel webhook from your server for one of its easyCredit payments, without a query. The connector then unfreezes the cart.

  A cart with an `Initial` or `Pending` payment can still have a running attempt, so the first run skips it. The [order recovery job](docs/CommercetoolsFrontendIntegration.md#order-recovery-job) does not find these payments, because they were created before the go-live time. Thus, in the second run one day later, also select the carts whose easyCredit payment is `Initial` with a `lastModifiedAt` more than 24 hours ago. Call the cancel webhook for this payment. Do not cancel a `Pending` payment. Check it manually in the easyCredit merchant portal. Use the back-office API client, see [Back-office API client](docs/CommercetoolsFrontendIntegration.md#back-office-api-client).

### Known limitations in 1.2.0

- **Capture on shipment state blocks shipping if the connector is down.** Each `Shipped` update of each order then waits for the connector, see [Limits](docs/CapturePayment.md#limits).
- **The easyCredit alert after an accept.** The easyCredit express button has its own alert. If the shop has not redirected the shopper 10 seconds after the accept, the button shows this alert. The enabler hides this alert, so the shopper sees only the message of your shop.

  easyCredit offers no official way to disable the alert. So a new version of the easyCredit component can show the alert again. The connector does not measure the time from the click to the redirect. Keep `prepareCart` and your cart calls on the product page short.

<a id="added-1-2-0"></a>

### Added

- **Express checkout.** `POST /payments/express` starts an easyCredit payment for the cart of the session. The payment starts without customer data or addresses. `GET /payments/express/payment-method` tells the shop which express buttons to show. See [Create Express Payment](docs/CreateExpressPayment.md).
- **Express return.** `POST /payments/express/{paymentId}/return` copies the customer data and the address from easyCredit to the cart. The endpoint also sets the shipping method and syncs a lower cart total. Authorization checks express payments again. See [Express Return](docs/ExpressReturn.md) and [Authorize Payment](docs/AuthorizePayment.md#express-payments).
- **Abandoned express attempts are ended.** Two calls end an express attempt that the shopper left without a callback. These calls are the payment-method lookup and the payment creation for the cart of the session. See [Abandoned attempt](docs/CreateExpressPayment.md#abandoned-attempt).
- **Merchant amount limits.** `*_MIN_AMOUNT` and `*_MAX_AMOUNT` narrow the easyCredit order value limits for each payment type, also for the widget and the express button. See [Merchant amount limits](docs/GetPaymentMethod.md#merchant-amount-limits).
- **Express button.** The new enabler component `createExpressButtonBuilder()` renders the `easycredit-express-button` web component on the product page or the cart. On a click, the button starts `POST /payments/express`. See [Express button component](docs/WebComponents.md#express-button-component).
- **Express button on the product page.** The option `productTypeId` hides the payment types that exclude the product. `setAmount(amount)` changes the amount without a new `mount()`. See [Which payment types the button shows](docs/WebComponents.md#which-payment-types-the-button-shows) and [Set the amount on the product page](docs/WebComponents.md#set-the-amount-on-the-product-page).
- **Express button width.** The option `fullWidth` makes the button fill the width of its container. An older enabler ignores this option. See [Options](docs/WebComponents.md#options).
- **Express button render.** `mount()` and `setAmount()` resolve `true` in two cases: when the easyCredit button has rendered, or 5 seconds after the component added the button without a render. In the second case, the button still shows when the easyCredit script arrives later. The methods resolve `false` when no button shows. See [Mount and click behavior](docs/WebComponents.md#mount-and-click-behavior).
- **Widget visibility per page.** `WIDGET_VISIBILITY` (`PDP_AND_CART` default, `PDP` or `CART`) selects where the widget shows. The widget also accepts an optional `placement`. The default keeps the current behavior. See [Placement](docs/WebComponents.md#placement).
- **Checkout alert.** The new checkout component option `alert` shows a text above the component. See [Alert](docs/WebComponents.md#alert).
- **Capture on shipment state.** With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, the connector captures the payment when the order changes to `Shipped`. The post-deploy script registers an API Extension on order updates for this. A failed capture does not stop the order update. See [Capture on shipment state](docs/CapturePayment.md#capture-on-shipment-state).

<a id="changed-1-2-0"></a>

### Changed

- **Breaking: new error codes.** Codes that covered conditions with different shop actions are now split, and each code has a constant value. Codes changed for refunds, payment states, commercetools errors and easyCredit errors. The new page [Error codes](docs/ErrorCodes.md) lists all codes. See [Breaking changes in 1.2.0](#breaking-changes-in-120).
- **Breaking: a missing scope on capture and refund returns `403`.** See [Breaking changes in 1.2.0](#breaking-changes-in-120), [Capture Payment](docs/CapturePayment.md) and [Refund Payment](docs/RefundPayment.md).
- **Widget amount.** For an amount of `0` or less, the widget makes no request and shows nothing. A widget of an earlier mount in the container is removed.
- **Widget mount.** `mount()` of the widget now resolves `true` or `false`, see [Breaking changes in 1.2.0](#breaking-changes-in-120). A new mount replaces the widget of an earlier mount in the same container. So the shop no longer needs to clear the container, see [Widget component](docs/WebComponents.md#widget-component).
- **Cart freeze at authorization.** Create Payment and Create Express Payment no longer freeze the cart. Authorize Payment freezes and checks the cart, see [Breaking changes in 1.2.0](#breaking-changes-in-120) and [Cart freeze](docs/CreatePayment.md#cart-freeze).
- **Private persons only for installment.** Installment payment refuses a Business Unit or a company with `400 CorporateCustomerNotAllowed`, like pay by invoice, see [Breaking changes in 1.2.0](#breaking-changes-in-120).
- `paymentSwitchPossible` is `true` only when both payment types are on, see [Breaking changes in 1.2.0](#breaking-changes-in-120) and [Switching on the easyCredit page](docs/CreatePayment.md#switching-on-the-easycredit-page).
- Browsers can cache the CORS preflight of the processor for 2 hours (`Access-Control-Max-Age: 7200`), so fewer `OPTIONS` requests reach the processor.
- The cancel webhook keeps the cart frozen while another easyCredit payment on the cart is `Success` and waits for its order. See [Cancel Payment](docs/CancelPayment.md).
- **Capture errors on the payment.** A failed capture writes the error into the new payment custom field `easyCreditCaptureError`: from the capture API, from capture on shipment state and from a `FAILED` booking notification. A successful capture call clears the field. A payment without a custom type gets the payment custom type for this. See [Capture error field](docs/CapturePayment.md#capture-error-field).
- **Address check at authorization.** For a regular payment, authorization refuses a cart if the billing or shipping address changed after Create Payment. The response is `400 AddressChangedAfterApproval`, see [Breaking changes in 1.2.0](#breaking-changes-in-120) and [Authorize Payment](docs/AuthorizePayment.md#workflow).

<a id="configuration-1-2-0"></a>

### Configuration

- `EXPRESS_BUTTON_ENABLED` (default `0`) activates the express button. `EXPRESS_BUTTON_VISIBILITY` (default `PDP_AND_CART`) selects where the button shows. See [Configure processor settings](processor/README.md#configure-processor-settings).
- `PAYMENT_CUSTOM_TYPE_KEY` (default `easy-credit-payment`) names the payment custom type. The type holds the express flags and the capture error field. See [Configure processor settings](processor/README.md#configure-processor-settings).
- `CAPTURE_TRIGGER` (`API` default, or `CT_SHIPMENT_STATE`) selects what starts the capture. `CT_SHIPMENT_STATE` needs the scope `manage_extensions`. See [Capture on shipment state](docs/CapturePayment.md#capture-on-shipment-state).
- `WIDGET_VISIBILITY` (default `PDP_AND_CART`) selects where the widget shows. See [Placement](docs/WebComponents.md#placement).
- `INSTALLMENT_PAYMENT_MIN_AMOUNT`, `INSTALLMENT_PAYMENT_MAX_AMOUNT`, `BILL_PAYMENT_MIN_AMOUNT` and `BILL_PAYMENT_MAX_AMOUNT` (optional) narrow the easyCredit order value limits. See [Merchant amount limits](docs/GetPaymentMethod.md#merchant-amount-limits).
- `REDIRECT_ALLOWED_HOSTS` (optional) limits the hosts of the redirect links of regular and express payments. See [Redirect links](docs/CreatePayment.md#redirect-links).
- The optional `view_customers` scope lets express payments send the account creation date as `customerSince`. See [Customer relationship](docs/CreateExpressPayment.md#customer-relationship).

### Security

- Express redirect links must always be absolute `http` or `https` URLs without user name or password. This rule also applies if `REDIRECT_ALLOWED_HOSTS` is not set. See [Redirect links](docs/CreatePayment.md#redirect-links).
- The connector logs failed commercetools cart and payment updates without the request body. The request body can contain the address and email of the shopper. For the dropped error message of a failed cart update, see [Breaking changes in 1.2.0](#breaking-changes-in-120).
- The enabler escapes the attribute values of the checkout and summary components.
- Updated dependencies to fix npm audit findings, for example in `cross-spawn`, `ws` and `@fastify/static`.

## [1.1.0] - 2026-11-16

This release adds pay by invoice next to installment. It also improves payment creation, authorization, capture and refunds.

Install these parts:

- **Processor and enabler `1.1.0`, deployed from the same build.** The processor and the enabler are two applications of one connector deployment.
- **Runtime enabler:** Load the enabler from the asset URL of the deployed connector. See [Load the enabler](docs/CommercetoolsFrontendIntegration.md#load-the-enabler).
- **TypeScript types:** Add the npm package `@shopmacher/easy-credit-commercetools-component@^1.1.0` as a development dependency. Version `1.0.2` does not have `isAvailable` and `paymentType`.

### Upgrade notes

The installment request fields of 1.0.x do not change. Some responses and transaction states change.

#### Upgrade checklist

Do the steps in this order. Each item has a label:

- **All shops:** every shop must do it.
- **Invoice only:** only a shop that sets `BILL_PAYMENT_ENABLED=1` must do it.
- **Optional:** a shop can do it.

The processor and the enabler are two applications of one connector deployment. They come from the same build. Do not combine a processor and an enabler of different versions.

1. **Before the deploy.** These changes also work with 1.0.x. Release them before the deploy.
   1. **All shops. API client scopes for capture and refund.** The token must have `manage_payments`, `manage_checkout_payment_intents` or `manage_project`. See [Details](#details).
   2. **All shops. Webshop access and limits.** Make sure that the connector can read the easyCredit webshop configuration. Send the `curl` request in [Details](#details). The fixed limits of 1.0.x (200 to 10000 EUR) are removed. The limits now come only from easyCredit.
   3. **All shops. Capture body.** If `trackingNumber` has more than 50 characters, the API returns `400`.
   4. **All shops. Refund amount.** If `amount` has more than two decimal places, the API returns `400 InvalidRefundAmount`. If `amount` is more than the remaining refundable balance, the API also returns `400 InvalidRefundAmount`. Open refunds count against this balance.
   5. **All shops. Get Payment response.** These `decision` fields are optional now: `interest`, `totalValue`, `numberOfInstallments`, `installment`, `lastInstallment`, `mtan` and `bankAccountCheck`. Typed consumers must accept missing values.
   6. **All shops. Several easyCredit payments per order.** A cart or an order can have more than one easyCredit payment. Cancelled, declined and failed attempts stay on the cart with a `Failure` transaction. For capture, refund and order display, use the payment with a `Success` authorization. See [Find the used payment](docs/CommercetoolsFrontendIntegration.md#find-the-used-payment).
   7. **All shops. Match payments on `paymentInterface`.** Find easyCredit payments by `paymentMethodInfo.paymentInterface` `easycredit` (case-insensitive). Do not use `method === 'easycredit'`. Invoice payments have `method` `BILL_PAYMENT`.
   8. **Invoice only. Read `method` when you need it.** Do not keep the payment type from payment creation. Read `paymentMethodInfo.method` at capture, refund or display time. The reasons:
      - If `BILL_PAYMENT_ENABLED=1`, the connector sends `paymentSwitchPossible: true` to easyCredit. easyCredit can then offer a switch between the payment types on its page.
      - The switch is also possible for a payment that the shopper started as installment.
      - After a switch, the connector changes `paymentMethodInfo.method` and `paymentMethodInfo.name`.
      - If you set `BILL_PAYMENT_ENABLED` back to `0`, payments with `method` `BILL_PAYMENT` keep this value.
   9. **All shops. Select the deploy time.** Deploy at a time with few checkouts, so that few payments are in flight (see *In-flight payment* in [Terms](docs/CommercetoolsFrontendIntegration.md#terms)). This time has no fixed length. In the sandbox, easyCredit expired an open transaction about 30 minutes after the last action of the shopper. easyCredit does not document this value.
2. **Deploy the processor and the enabler together.** Deploy release `1.1.0` to the existing deployment. Use the Connect API action [Redeploy](https://docs.commercetools.com/connect/deployments#redeploy) with `updateConnector: true`. This action updates the connector of the deployment to its latest published state. If you omit `configurationValues`, the existing configuration values do not change. The new settings of 1.1.0 are optional and have defaults, see [Configuration](#configuration-1-1-0). Do not set `skipScripts` to `true`, because the post-deploy script must run. The Merchant Center documentation describes **Redeploy** only for a failed installation.
   - **Public connector from the Connect marketplace:** Redeploy is sufficient.
   - **Organization connector:** first set the release tag of 1.1.0 with the action [Set Repository](https://docs.commercetools.com/connect/connectors-staged#set-repository) and publish the connector again. Then redeploy. See [Update your Connector](https://docs.commercetools.com/connect/getting-started#update-your-connector).

   Write down the go-live time of 1.1.0: the time when [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment) shows the status `Deployed`. A deployment can take up to 15 minutes. Payments created before this time go to the manual review of step 5. The [order recovery job](docs/CommercetoolsFrontendIntegration.md#order-recovery-job) takes the payments created after it. The job uses this time as its lower time limit.
3. **After the deploy.**
   1. **All shops. Version.** Read the deployment with [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment). `connector.repository.tag` must be the tag of release 1.1.0 or later.
   2. **All shops. Post-deploy script.** Check that the post-deploy script added the interest fields. Read the transaction custom type through the API, see [Details](#details). Do not rely on the deployment status.
   3. **All shops. Connector URLs.** Read the processor URL and the asset URL of the deployment again. Make sure that your shop configuration uses these values. See [Connector deployment](docs/CommercetoolsFrontendIntegration.md#connector-deployment).
   4. **All shops. Notification URL.** The notification URL does not change in 1.1.0. Make sure that `<PROCESSOR_URL>/easycredit-notification` is registered in the easyCredit merchant portal. Without it, `Charge` and `Refund` transactions stay `Pending`. See [Notification URL](docs/CommercetoolsFrontendIntegration.md#notification-url).
   5. **All shops. Scopes.** Monitor the first capture and refund calls of your back office. A `401 invalid_token` means that the token has none of the scopes of step 1.1.
   6. **All shops. Reconcile.** Reconcile open refunds and uncertain captures in the easyCredit merchant portal. See [Details](#details).
   7. **All shops. Order recovery job.** Start a scheduled job that completes or cancels easyCredit payments that the checkout did not complete. Start it immediately after the deploy, not with the shop code of step 4. The job calls only the processor and the commercetools API, so it does not need the 1.1.0 shop code. Give it the go-live time of 1.1.0 as its lower time limit. See [Order recovery job](docs/CommercetoolsFrontendIntegration.md#order-recovery-job).
4. **Release the shop code.** Release it after the deploy. If you release it before the deploy, the asset URL still serves the 1.0.x enabler. The 1.0.x checkout component has no `isAvailable`, so the shop code of [Show the payment methods](docs/CommercetoolsFrontendIntegration.md#show-the-payment-methods) hides all easyCredit payment methods.
   1. **All shops. Runtime enabler.** Load the enabler from the asset URL, see [Load the enabler](docs/CommercetoolsFrontendIntegration.md#load-the-enabler). Remove each runtime import of the npm package `@shopmacher/easy-credit-commercetools-component`. Keep the package `^1.1.0` as a development dependency, and use it only in `import type` lines.
   2. **Invoice only. Components.** Give `paymentType` to the checkout, label and summary components. Use `isAvailable()` to decide which methods to show. See [Web Components](docs/WebComponents.md).
   3. **Invoice only. Enable pay by invoice.** Set `BILL_PAYMENT_ENABLED=1` last, after the shop code and the back office are ready. Change the configuration in the Merchant Center: open **Manage connectors**, click the **Installations** tab and select the connector, see [Manage installed Connectors](https://docs.commercetools.com/merchant-center/connect#manage-installed-connectors). If you use the Redeploy action instead, do not set `updateConnector: true`, because it can also install a newer release. The Connect documentation does not say if a partial `configurationValues` keeps the other values. Thus send the full configuration of the `processor` application, also the secured values.
   4. **Optional. Authorize body.** `POST /payments/:paymentId/authorize` accepts an optional `waitForAuthorization` (boolean). If your commercetools Frontend shop calls authorize from a BFF action, see [Authorize and create the order](docs/CommercetoolsFrontendIntegration.md#authorize-and-create-the-order).
   5. **Optional. Widget configuration call.** `GET /operations/widget-enabled` is public now. The call does not need the `X-Session-Id` header.
   6. **Optional. Cancel return page.** If the cancellation fails, the shopper goes back to your cancel or denial URL with `error=cancel_failed` in the query. If the payment is already authorized, the shopper goes to your success URL. See [Cancel Payment](docs/CancelPayment.md).

   Until you release the shop code, a shop that bundles the 1.0.x npm enabler continues to work, for installment only. The 1.0.x components send no `paymentType`, so the processor uses `INSTALLMENT_PAYMENT`. The 1.0.x checkout component has no `isAvailable` and cannot hide the form. If the processor refuses the cart, the form shows an alert. The 1.1.0 processor signs the cancel and denial links of the new payments, so these links work.
5. **In-flight payments.** The cancel and denial links of payments from before the deploy return `400 InvalidRedirectUrl`. The connector does not cancel these payments. For the effects, see [Details](#details). Do these steps:
   1. **All shops.** If the shopper selects a payment method that is not easyCredit, call the cancel webhook from your server, without a query, only for an `Initial` payment. This call needs no signature. See [Cancel Payment](docs/CancelPayment.md#request-from-your-server). The cancel webhook refuses a `Pending` payment with `400 PaymentInProgress`, unless easyCredit reports `DECLINED` or `EXPIRED`. 1.0.x set `Pending` also when the authorization request failed, but easyCredit can also have authorized the payment. Thus examine each `Pending` payment in the easyCredit merchant portal, as in step 5.2.
   2. **All shops.** The order recovery job does not touch payments that were created before the go-live time. Examine these payments one time by hand. Use the queries of the order recovery job with `createdAt < "<go-live time>"` instead of the lower time limit, and without the limit `lastModifiedAt > "<now minus 24 hours>"`. Also add a lower limit, for example `createdAt > "<go-live time minus 30 days>"`. 30 days is an example value. Without a lower limit, the queries find each abandoned payment of 1.0.x. Also query the `Failure` payments with the same time limits: `paymentMethodInfo(paymentInterface="easycredit") and transactions(type="Authorization" and state="Failure")`. Keep only the `Failure` payments whose cart is `Ordered`. For each payment, read its cart and look at the transaction in the easyCredit merchant portal. Then decide:
      - `Success` and the cart is `Ordered`: this is a normal order. Do nothing.
      - The cart is `Ordered` and the payment is `Pending`, `Initial` or `Failure`: 1.0.x returned `204` and set `Pending` also when the authorization request failed. 1.0.x also left `Initial` when authorize failed before the `Pending` write, and it set `Failure` when a cancel failed on an ordered cart. Thus a shop can have created an order for a payment that is not authorized. Examine the transaction in the easyCredit merchant portal first. If the portal does not show the transaction as authorized, stop the order. Do not ship it. Contact the shopper. Do not call the cancel webhook. If the portal shows the transaction as authorized and the payment is `Pending` or `Initial`, call authorize with `{ "waitForAuthorization": true }`. Authorize reads the easyCredit status and sets the transaction to `Success`. If the portal shows the transaction as authorized and the payment is `Failure`, the API cannot complete it. Settle it manually in the portal and in commercetools. If the cart amount and the easyCredit amount are different, authorize returns `400 AmountMismatch` and sets the transaction to `Failure`. Then do not ship the order. Settle the amount difference manually in the merchant portal, and contact the shopper.
      - `Success` without an order: create the order, or contact the shopper.
      - `Pending` without an order: 1.0.x also set `Pending` when the authorization request failed. If easyCredit shows the transaction as authorized, call authorize and create the order. If the portal shows that the transaction is not authorized, follow [Settle a stuck Pending payment](docs/CancelPayment.md#settle-a-stuck-pending-payment). The cancel webhook refuses a `Pending` payment with `400 PaymentInProgress`, unless easyCredit reports `DECLINED` or `EXPIRED`.
      - `Initial` and the cart is not `Ordered`: call the cancel webhook from your server, without a query. If it returns `400 TransactionIsAuthorized`, treat the payment as `Pending`.
6. **Rollback to 1.0.x.** These steps are guidance only. The rollback is not tested. Test the rollback in a test project before you do it in production:
   - Roll back the shop code together with the connector. The asset URL then serves the 1.0.x enabler. The 1.0.x checkout component has no `isAvailable`. The shop code of [Show the payment methods](docs/CommercetoolsFrontendIntegration.md#show-the-payment-methods) treats a missing `isAvailable` as "not available", so it hides all easyCredit payment methods.
   - If you keep the 1.1.0 shop code, treat a missing `isAvailable` as available for `INSTALLMENT_PAYMENT` only. Keep `BILL_PAYMENT` hidden. The 1.0.x component ignores `paymentType`, so it renders a second installment form.
   - In 1.0.x, `GET /operations/widget-enabled` needs a valid session. The widget and the label component read this endpoint. Without a session, for example on the product page, the widget and the label do not show.
   - The transaction custom type keeps `easyCreditInterest` and `easyCreditTotalValue`. The 1.0.x post-deploy script does not remove fields.
   - Payments with `method` `BILL_PAYMENT` and the `paymentMethodInfo.name` values stay. 1.0.x checks only `paymentInterface`, so 1.0.x accepts these payments for capture and refund. Before a rollback, test the capture and the refund of an invoice payment with 1.0.x in a test project.
   - 1.0.x creates only installment payments. 1.0.x uses the fixed limits of 200 to 10000 EUR again.
   - Refunds that 1.1.0 left in `Initial` stay `Initial`, because 1.0.x notifications update only `Pending` refunds.
   - 1.0.x does not check the `sig` parameter of cancel links.

#### Details

- **Breaking: check the API client scopes.** Capture and refund now need `manage_payments`, `manage_checkout_payment_intents` or `manage_project`. A token without one of these scopes gets `401 invalid_token`.
- **The connector API client needs no new scope.** Add `view_product_types` to `CTP_SCOPES` only if you set an `*_EXCLUDED_PRODUCT_TYPES` variable.
- **Make sure that the webshop access works before you upgrade.** The activation and the limits of the two methods now come from `GET /payment/v3/webshop/{webShopId}`. If the connector has no valid data that is not expired, payment-method lookup and payment creation return `503 EasyCreditUnavailable`. The widget is then hidden. There are no fallback limits. The fixed 200 to 10000 EUR limits of 1.0.x are removed, and the limits from easyCredit can be different. See [webshop configuration](docs/GetPaymentMethod.md#webshop-configuration). To check the access, send this request with the `WEBSHOP_ID` and the `API_PASSWORD` of the connector:

  ```sh
  curl -u '<WEBSHOP_ID>:<API_PASSWORD>' 'https://ratenkauf.easycredit.de/api/payment/v3/webshop/<WEBSHOP_ID>'
  ```

  The response must have the status `200`. It must contain `installmentPaymentActive` (boolean), `minInstallmentValue` and `maxInstallmentValue` (numbers). For pay by invoice, it must also contain `billPaymentActive`, `minBillingValue` and `maxBillingValue`. The minimum must not be more than the maximum. If `availability` is `false`, the connector offers no payment type.
- **Breaking: old cancel and denial links stop working.** These links now need a signature. The links of in-flight payments have no signature. If the shopper of such a payment cancels, or easyCredit declines the payment, this occurs:
  - The browser shows a JSON error `400 InvalidRedirectUrl` from the processor. The shopper does not return to the shop.
  - The connector does not cancel the payment. The cart stays frozen.
  - If the shopper starts a new easyCredit payment in the shop, Create Payment discards the old attempt. This works only if the old attempt is `Initial` and easyCredit does not report it as `AUTHORIZED`. Otherwise Create Payment returns `400 PaymentInProgress`. This also occurs if the easyCredit status lookup fails with an error other than `404` or `410`.
  - 1.0.x set a transaction to `Pending` also when the authorization request failed. Create Payment returns `400 PaymentInProgress` for these payments too.

  The success links do not change. A shopper who completes the easyCredit form returns to the shop as before.

  For the steps, see step 5 of the [upgrade checklist](#upgrade-checklist).

  The signature uses `API_PASSWORD` as the key. Thus, a change of `API_PASSWORD` also breaks the links of open payments in the same way.
- **Breaking for integrations that use callback redirects.** In 1.0.x, the authorization callback redirected with `302` to the query parameter `redirectUrl`, if the call had one. In 1.1.0, the callback ignores `redirectUrl`. A successful call always returns `200` with the `paymentId`. A failed call still returns an error, for example `400 TransactionNotAuthorized` or `400 AmountMismatch`.
- **Breaking: invoice payments have `method` `BILL_PAYMENT`.** Code that matches `method === 'easycredit'` does not find invoice payments. This code also does not find installment payments that the shopper switched to invoice. Match on `paymentInterface` (case-insensitive). Installment payments keep `easycredit`.
- **Breaking for typed consumers: the `decision` fields of Get Payment are optional.** easyCredit sends `null` for fields that do not apply, for example the interest of an invoice payment. The connector does not return these fields.
- **Check that the post-deploy script of the 1.1.0 deployment added the interest fields.** The post-deploy script runs after a successful Connect deployment, see [Automation scripts](https://docs.commercetools.com/connect/automation-scripts). A deployment can show success also if the script failed, see [Verify the resource, not the status](https://docs.commercetools.com/certifications/deploy-marketplace-connector/deploy-a-connector-in-merchant-center). The script adds `easyCreditInterest` and `easyCreditTotalValue` to the transaction custom type. To check this, read the type with `GET /{projectKey}/types/key=<TRANSACTION_CUSTOM_TYPE_KEY>` (default key `easy-credit-technical-transaction-id`). Its `fieldDefinitions` must contain the two fields. Until the fields exist, writes to these fields log warnings, see [Transaction custom fields](docs/CreatePayment.md#transaction-custom-fields). The responses do not change.
- **Reconcile open refunds.** If a refund has no matching completed easyCredit booking, the refund stays `Initial` or `Pending`. Its amount stays reserved with no time limit. This also applies to legacy refunds that easyCredit booked under the ID of a different refund. Check the refund in the easyCredit merchant portal. Then correct the refund state through the commercetools API. See [refund recovery](docs/RefundPayment.md#process).
- **Examine old successful captures if their result is not certain.** Earlier versions could set failed capture bookings to `Success`. The upgrade does not correct these records. You cannot capture these payments again through the API. Reconcile them with the merchant portal.
- **Monitor the authorization warnings.** Examine `EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS` and `EASYCREDIT_AUTHORIZATION_SENT_ATTEMPT_DISCARDED`. easyCredit possibly authorized a payment that commercetools did not record as successful. The connector does not void this payment automatically. See [authorization errors](docs/AuthorizePayment.md#error-responses).

<a id="added-1-1-0"></a>

### Added

- **Pay by invoice (`BILL_PAYMENT`).** Pay by invoice is available next to installment. It is for private customers with German addresses, where the billing address and the shipping destinations match. It supports capture and full, partial and repeated refunds. Refunds before capture are also possible. Pay by invoice stays disabled until `BILL_PAYMENT_ENABLED=1` and easyCredit activates it. See [payment availability](docs/GetPaymentMethod.md#payment-type-availability).
- **Payment type selection and reporting.** Payment-method lookup and payment creation accept an optional `paymentType`. The lookup returns the availability and the limits of the two types. Get Payment returns the selected type. The stored `paymentMethodInfo.method` is `BILL_PAYMENT` for invoice and stays `easycredit` for installment. New payments also store `paymentMethodInfo.name` (`{ "de": "easyCredit Ratenkauf" }` or `{ "de": "easyCredit Rechnung" }`). See [Create Payment](docs/CreatePayment.md).
- **Switch on the easyCredit page.** If invoice is enabled, easyCredit can offer a switch between the payment types. The connector records the final type. Where necessary, the connector checks the eligibility again before authorization. The connector rejects a switch in the two directions if the final type is switched off in the connector. The connector also rejects the switch if the cart does not qualify for the final type. The easyCredit sandbox page did not offer the switch (last check on 2026-11-12), so the sync is not tested. See [payment type switching](docs/AuthorizePayment.md#sync-the-final-payment-type).
- **Installment interest details.** Authorization transactions store `easyCreditInterest` and `easyCreditTotalValue` when these values are available. After a switch to invoice, the connector removes these fields.
- **Optional wait for authorization.** Set `waitForAuthorization: true` to wait for the easyCredit authorization and the commercetools `Success`. The easyCredit requests and the polling share a 30-second budget. If the confirmation is still pending at the end of the budget, the API returns `504 AuthorizationTimeout`. See [Authorize Payment](docs/AuthorizePayment.md).
- **Checkout support for the two methods.** The checkout, label and summary components accept `paymentType`. The optional `CheckoutComponent.isAvailable()` helps the shop decide which methods to show. One page can have more than one checkout component. The widget can show the two methods. See [Web Components](docs/WebComponents.md).

<a id="changed-1-1-0"></a>

### Changed

- **`GET /operations/widget-enabled` is public.** The call does not need `X-Session-Id` now. Thus, pages without a checkout session can show the widget.
- **Availability is checked before cart details.** Payment-method lookup and payment creation check activation, limits and excluded items first. Then they check addresses and currency. Availability errors come first. Amount messages use German number format. See [Get Payment Method](docs/GetPaymentMethod.md).
- **Unavailable methods are hidden at checkout.** Disabled methods and unavailable webshop data no longer show as installment widget alerts. If the amount is outside the invoice limits, invoice is also hidden. Installment still shows an amount alert. The widget uses `paymentTypes` from `GET /operations/widget-enabled`. If this list is empty, the widget is hidden. If the webshop lookup takes more than 1.5 seconds, that request returns an empty list. The lookup continues and fills the cache for the next request. See [component availability](docs/WebComponents.md#availability).
- **Get Payment updates the stored details.** Get Payment synchronizes payment type switches and interest fields. After a switch, Get Payment can return `400` (transaction failed, cart unfrozen), `502 PaymentTypeUnknown` or `503`. See [Get Payment](docs/GetPayment.md#failure-modes-for-the-frontend). The connector now omits `decision` fields that easyCredit sends as `null`. Before, it returned them as `0` or `{}`.
- **Authorization retries use the current state.** If the authorization is already `Success`, the API returns `204`. If easyCredit already authorized an attempt, the attempt can complete in commercetools. A sequential retry does not send a `Pending` authorization again. The easyCredit status lookup and the authorization request share a 30-second budget, also without `waitForAuthorization`. See [authorization workflow](docs/AuthorizePayment.md#workflow).

### Fixed

**Capture**

- The connector records the charge as `Pending` before it calls easyCredit. Thus, early notifications can find the charge.
- If the connector cannot read the easyCredit transaction before it sends the capture, the API returns an error, for example `502` or `504 CaptureFailed`. The payment does not change.
- If easyCredit does not answer, or answers with `5xx`, the API returns an error. The charge stays `Pending`, because easyCredit can still book the capture. A later capture request settles the charge from the easyCredit bookings or sends the capture again.
- If easyCredit answers `409` (it already has a capture), the API returns `204`. The charge stays `Pending` until the booking result.
- If easyCredit rejects the first capture with a different error, the charge changes to `Failure`. The API returns the error. A later capture request then sends a new capture. The exception: easyCredit has a failed capture booking.
- If easyCredit rejects a capture that the connector sends again, the charge stays `Pending`.
- If easyCredit reports a failed capture booking, the charge changes to `Failure`. The connector then sends no more captures. Each later capture request returns `400 CaptureBookingFailed`. For the next steps, see [after a failed capture](docs/CapturePayment.md#after-a-failed-capture).
- The maximum length of `trackingNumber` is 50 characters. For errors and retry behavior, see [Capture Payment](docs/CapturePayment.md).

**Refund**

- After a timeout, a network failure or an easyCredit server error, the refund stays open. The API still returns `202`. The refund state is `Pending`. If the connector cannot save this state update, the state is `Initial`. **Do not send the refund again:** each request creates a separate refund, and easyCredit possibly booked the first one.
- The connector can recover missed notifications from the bookings. It does this during later refund requests, during capture requests that read bookings, or during a manual notification call. Each refund now uses its own booking ID and has a timestamp. Refund state updates retry after version conflicts. The connector processes combined capture and refund notifications one after the other, so that the writes do not conflict.
- The sent amounts and the stored amounts now match. If an amount has more than two decimal places, the API returns `400 InvalidRefundAmount`. If an amount is more than the remaining refundable balance, the API also returns `400 InvalidRefundAmount`. Open refunds count against this balance. For recovery and reconciliation, see [Refund Payment](docs/RefundPayment.md).

**Authorization and callbacks**

- If easyCredit rejects an authorization request or does not answer, the API now returns an error and the transaction stays `Initial`. Before, the API returned a misleading `204` and set the state `Pending`.
- Authorization and callbacks check the amounts. They also handle declined and expired transactions. Before authorization, the connector checks the invoice address and company rules again. Orders created immediately after authorization can still complete the payment update.
- Concurrent authorization calls and callbacks keep the final `Success` and `Failure` states. If the connector discards an attempt while it sends the authorization, the API returns `400 TransactionNotAuthorized`. See [Authorize Payment](docs/AuthorizePayment.md).

**Cancellation and payment creation**

- **Cancellation refuses `Pending` payments.** The cancel webhook returns `400 PaymentInProgress` for a `Pending` payment and changes nothing, because easyCredit can still authorize it. 1.0.x set such a payment to `Failure`. The exception: easyCredit reports `DECLINED` or `EXPIRED`. Then the cancel continues. The cancel webhook writes `Failure` only if the transaction state did not change after its first read. A parallel authorization that sets `Pending` thus cannot end in `Failure`. See [Cancel Payment](docs/CancelPayment.md#conditions).
- Cancellation handles missing or expired easyCredit transactions and repeated calls. Without a redirect URL, an authorized payment returns `400 TransactionIsAuthorized`. With a signed browser link, an authorized payment redirects to the success URL of the shop. The connector unfreezes the cart only when no other easyCredit attempt is open. See [Cancel Payment](docs/CancelPayment.md).
- Payment creation replaces stale attempts. Payment creation returns `400 PaymentInProgress` if an earlier attempt blocks a new payment. It also returns this error if the connector cannot check the status of the earlier attempt. The connector validates cart changes during creation again. If a failure occurs after the freeze, the connector starts a cleanup. See [Create Payment](docs/CreatePayment.md).
- Before the connector creates the easyCredit transaction, the address validation finds these problems: missing billing details and invalid postal codes (`400 InvalidAddress`), and differences in `additionalStreetInfo`. Payment-method lookup uses the same checks.
- Each checkout component now handles only the submissions from its own easyCredit element.
- easyCredit errors that are not JSON keep their HTTP status. Before, they became `500`.

<a id="configuration-1-1-0"></a>

### Configuration

- `BILL_PAYMENT_ENABLED` has the default `0`. `INSTALLMENT_PAYMENT_ENABLED` has the default `1`. Set each one to `0` or `1` to control which methods the connector offers.
- The two methods support excluded product types and custom line items through their `BILL_PAYMENT_EXCLUDED_*` and `INSTALLMENT_PAYMENT_EXCLUDED_*` settings. Product type exclusions need `view_product_types` in `CTP_SCOPES`. If the lookup fails, the API returns `503 BillPaymentCheckFailed` or `503 InstallmentPaymentCheckFailed`. For the variable names and list formats, see [excluded cart items](docs/GetPaymentMethod.md#excluded-cart-items).
- `WEBSHOP_CACHE_TTL` sets the cache time for the webshop configuration and the excluded product types. The range is `0` to `3600` seconds. The default is `300`.
- If one of these new settings is empty, the connector uses the default. An invalid value stops the post-deploy step and the processor startup.

### Security and development

- Updated dependencies to address known vulnerabilities, for example in Fastify, `@fastify/static` and `compression`.
- Added a root `.nvmrc` for Node.js 20. The setup instructions use `nvm use`.
- Processor coverage now includes all source TypeScript files, except declarations and Jest setup files. The minimum is 80% for branches, functions, lines and statements.
