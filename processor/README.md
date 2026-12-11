# Processor configuration

This page is the reference for the settings of the processor application: their syntax, valid values and defaults. It also lists the API pages of the processor and the startup errors of invalid settings. For the order of the integration steps, see the [commercetools Frontend integration guide](../docs/CommercetoolsFrontendIntegration.md).

For the architecture, see [Architecture Principles](../README.md#-architecture-principles).

## Table of Contents

- [Configure processor settings](#configure-processor-settings)
- [Features](#features)
- [Troubleshooting](#troubleshooting)

## Configure processor settings

You set these values in commercetools Connect when you deploy the connector. To change a value later, change the configuration of the installed connector in the Merchant Center, see [Manage installed Connectors](https://docs.commercetools.com/merchant-center/connect#manage-installed-connectors). [connect.yaml](../connect.yaml) lists the variables and their defaults. In the examples, replace `{region}` with the region of your project, for example `europe-west1.gcp`. See [Hosts](https://docs.commercetools.com/api/general-concepts#hosts).

If a setting of the [Invalid settings](#invalid-settings) table has an invalid value, the processor does not start. Invalid merchant amount limits do not stop the processor.

| Configuration | Description |
| --- | --- |
| WEBSHOP_ID | The easyCredit webshop ID from your portal, 1 to 30 characters. The connector needs it to get authorization for calls to the easyCredit APIs. |
| API_PASSWORD | The easyCredit API password from your portal, 1 to 50 characters. The connector needs it to get authorization for calls to the easyCredit APIs. The connector also uses the password to sign the cancel and denial links of each payment. If you change the password, the cancel and denial links of open easyCredit [attempts](../docs/CommercetoolsFrontendIntegration.md#terms) answer `400 InvalidRedirectUrl`. The connector then does not cancel these payments. With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, the post-deploy script must complete after a change, or each `Shipped` update fails. |
| WIDGET_ENABLED | `0` or `1` (default `1`). Main switch. If this value is `0`, the widget and the label component do not show anywhere, and `WIDGET_VISIBILITY` has no effect. The checkout component and the summary component do not read this value. |
| WIDGET_VISIBILITY | `PDP_AND_CART` (default), `PDP` or `CART`. Selects where the widget shows if `WIDGET_ENABLED` is `1`. The label component ignores this value. For how the widget gets its placement, see [Placement](../docs/WebComponents.md#placement). |
| EXPRESS_BUTTON_ENABLED | `0` or `1` (default `0`). If this value is `1`, the express button shows. This setting is independent of `WIDGET_ENABLED`. The setting controls only the button. The express endpoints do not check it. An empty value counts as not set. For what the button does, see [Express button component](../docs/WebComponents.md#express-button-component). |
| EXPRESS_BUTTON_VISIBILITY | `PDP_AND_CART` (default), `PDP` or `CART`. Selects where the express button shows. This setting has an effect only if `EXPRESS_BUTTON_ENABLED` is `1`. An empty value counts as not set. The processor checks this value also if the button is off. If you do not use express, do not set the two express settings. |
| CTP_CLIENT_ID | commercetools Composable Commerce client ID of the connector API client. |
| CTP_CLIENT_SECRET | commercetools Composable Commerce client secret of the connector API client. |
| CTP_PROJECT_KEY | commercetools Composable Commerce project key. |
| CTP_SCOPES | Scopes of the connector API client, separated by spaces. The value must include `view_api_clients manage_orders manage_payments view_types manage_types view_sessions introspect_oauth_tokens manage_checkout_payment_intents`. If you set an `*_EXCLUDED_PRODUCT_TYPES` variable, add `view_product_types`. If `CAPTURE_TRIGGER` is `CT_SHIPMENT_STATE`, add `manage_extensions`. You cannot add a scope to an existing API client, so create a new client for a new scope. Optionally add `view_customers`: express payments then send the account creation date of a logged-in customer as `customerSince`. Without this scope, the connector uses the date of the first order of the customer, see [Create Express Payment](../docs/CreateExpressPayment.md). This is not the API client of your frontend (BFF). See [Configuration](../docs/CommercetoolsFrontendIntegration.md#configuration). |
| CTP_REGION | commercetools Composable Commerce API region, for example `europe-west1.gcp` (default). If you change the region, also set `CTP_API_URL`, `CTP_AUTH_URL`, `CTP_SESSION_URL`, `CTP_JWKS_URL` and `CTP_JWT_ISSUER` for this region. Their defaults are for `europe-west1.gcp`. |
| CTP_API_URL | commercetools API URL, for example `https://api.{region}.commercetools.com`. |
| CTP_AUTH_URL | The commercetools Composable Commerce authentication endpoint, for example `https://auth.{region}.commercetools.com`. The connector uses it to initialize the commercetools Payment SDK. The Payment SDK then secures the connector endpoints that need a commercetools access token. |
| CTP_SESSION_URL | The commercetools Composable Commerce Session endpoint, for example `https://session.{region}.commercetools.com`. The connector uses it to initialize the commercetools Payment SDK. The Payment SDK then secures the connector endpoints that need commercetools sessions. |
| CTP_JWKS_URL | The commercetools Composable Commerce JWT key set endpoint, for example `https://mc-api.{region}.commercetools.com/.well-known/jwks.json` (default for `europe-west1.gcp`: https://mc-api.europe-west1.gcp.commercetools.com/.well-known/jwks.json). The connector uses it to initialize the commercetools Payment SDK. |
| CTP_JWT_ISSUER | The commercetools Composable Commerce JWT issuer for JWT validation, for example `https://mc-api.{region}.commercetools.com` (default for `europe-west1.gcp`: https://mc-api.europe-west1.gcp.commercetools.com). The connector uses it to initialize the commercetools Payment SDK. |
| DEBUG | `0` or `1`. If this is `1`, the connector logger shows log messages of the debug level. |
| INSTALLMENT_PAYMENT_ENABLED | `0` or `1` (default `1`). If this value is `1` and easyCredit has activated installment payment for the webshop, the connector offers it in the checkout. If this value and `BILL_PAYMENT_ENABLED` are both `0`, the connector offers no easyCredit payment method and logs a warning at startup. |
| BILL_PAYMENT_ENABLED | `0` or `1` (default `0`). If this value is `1` and easyCredit has activated pay by invoice for the webshop, the connector offers pay by invoice (`BILL_PAYMENT`). Pay by invoice is a separate payment method in the checkout. Before you set this value to `1`, check that your shop finds easyCredit payments by `paymentInterface`, see the [upgrade notes](../CHANGELOG.md#upgrade-notes). |
| INSTALLMENT_PAYMENT_EXCLUDED_PRODUCT_TYPES, BILL_PAYMENT_EXCLUDED_PRODUCT_TYPES | Optional list of product type keys, for example of vouchers. If a line item of the cart has one of these product types, the connector does not offer the payment type. This setting needs the `view_product_types` scope in `CTP_SCOPES`. For the list syntax, see [Exclusion lists](#exclusion-lists). |
| INSTALLMENT_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS, BILL_PAYMENT_EXCLUDED_CUSTOM_LINE_ITEMS | Optional list of custom line item slugs or keys. If the cart has a custom line item whose `slug` or `key` is in the list, the connector does not offer the payment type. For the list syntax, see [Exclusion lists](#exclusion-lists). |
| INSTALLMENT_PAYMENT_MIN_AMOUNT, INSTALLMENT_PAYMENT_MAX_AMOUNT | Optional order value range in EUR for installment payment. The range narrows the easyCredit limits and never extends them. For the syntax and invalid values, see [Merchant amount limits](#merchant-amount-limits). |
| BILL_PAYMENT_MIN_AMOUNT, BILL_PAYMENT_MAX_AMOUNT | The same for pay by invoice. |
| WEBSHOP_CACHE_TTL | A whole number of seconds from 0 to 3600 (default 300). The connector caches the easyCredit webshop configuration for this time: the activation status and the order value limits of each payment type. The connector also caches the product type lookup of the `*_EXCLUDED_PRODUCT_TYPES` lists for this time. |
| TRANSACTION_CUSTOM_TYPE_KEY | Key of the custom type for transaction resources (default `easy-credit-technical-transaction-id`). To share a custom type with other connectors, use an existing key. The post-deploy script adds the missing fields: `easyCreditTechnicalTransactionId`, `easyCreditInterest`, `easyCreditTotalValue`, `easyCreditCartFrozen`, `easyCreditAuthorizationSent` and `easyCreditAddressHash`. Without `easyCreditCartFrozen` and `easyCreditAuthorizationSent`, Authorize Payment fails. Without `easyCreditAddressHash`, Create Payment fails for the regular checkout. A deployment can show success also if the script failed. Thus check the fields through the API, see [Upgrade to 1.2.0](../CHANGELOG.md#upgrade-to-120). |
| PAYMENT_CUSTOM_TYPE_KEY | Key of the custom type for payment resources (default `easy-credit-payment`). The type flags express payments and holds the capture error field `easyCreditCaptureError`, see [Capture error field](../docs/CapturePayment.md#capture-error-field). To share a custom type with other connectors, use an existing key whose `resourceTypeIds` include `payment`. The post-deploy script creates the type or adds the missing fields `easyCreditExpress`, `easyCreditExpressPlaceholderAddress`, `easyCreditExpressShippingMethod` and `easyCreditCaptureError`. Until the type has the three express fields, the express endpoints return `503 ExpressNotConfigured`. This does not affect the regular checkout. |
| CAPTURE_TRIGGER | `API` (default) or `CT_SHIPMENT_STATE`. Selects what starts the capture. With `API`, the shop calls the capture API. With `CT_SHIPMENT_STATE`, the connector also captures the payment when the `shipmentState` of the order changes to `Shipped`. This value needs the `manage_extensions` scope, see [Setup](../docs/CapturePayment.md#setup). After a switch back to `API`, keep the scope for one deploy, so that the post-deploy script can delete the API Extension. See [Capture on shipment state](../docs/CapturePayment.md#capture-on-shipment-state). |
| REDIRECT_ALLOWED_HOSTS | Optional list of the host names that the redirect links of the shop can point to, for example `shop.example.com,www.shop.example.com`. If this value is set, Create Payment and Create Express Payment return `400 InvalidField` for any other link. We recommend this setting for production. For the syntax, see [Redirect hosts](#redirect-hosts). For the link check, see [Redirect links](../docs/CreatePayment.md#redirect-links). |

For the full rules on the payment types, the excluded items and the cache, see [Get payment method](../docs/GetPaymentMethod.md#payment-type-availability).

### Exclusion lists

These rules apply to the four `*_EXCLUDED_*` settings:

- The value is a comma-separated list. Empty lists (the default) exclude nothing.
- Each entry has at least 2 characters from `A-Z`, `a-z`, `0-9`, `_` and `-`. An invalid entry stops the processor.
- The connector ignores spaces around entries, empty entries and duplicates.
- Each payment type uses only its own two lists.
- Keep the product type lists short. If a list has more than 500 keys, or the query URL is too long for commercetools, the product type lookup always fails. The connector then does not offer the payment type.

For how the connector applies the lists, see [Excluded cart items](../docs/GetPaymentMethod.md#excluded-cart-items).

### Merchant amount limits

These rules apply to `INSTALLMENT_PAYMENT_MIN_AMOUNT`, `INSTALLMENT_PAYMENT_MAX_AMOUNT`, `BILL_PAYMENT_MIN_AMOUNT` and `BILL_PAYMENT_MAX_AMOUNT`:

- The values are in EUR, with up to 2 decimals and a dot as separator, for example `200` or `99.90`.
- All four settings are optional. For each payment type, you can set only a minimum, only a maximum or both.
- If a value is invalid, or the minimum is above the maximum, the connector drops both values of that payment type. Examples of invalid values are `1,50` and `-10`.
- In this case, the processor still starts and uses the easyCredit limits of that payment type. At startup, the processor logs the warning `Invalid BILL_PAYMENT_MIN_AMOUNT or BILL_PAYMENT_MAX_AMOUNT, using the easyCredit limits`, or the same text for `INSTALLMENT_PAYMENT`.
- If the range does not overlap the easyCredit limits, the connector logs a warning on the first check with these limits. An example is `BILL_PAYMENT_MIN_AMOUNT=6000` while easyCredit allows at most 5000 EUR. The connector does not warn for a payment type that is disabled.

For how the connector combines these limits with the easyCredit limits, see [Merchant amount limits](../docs/GetPaymentMethod.md#merchant-amount-limits).

### Redirect hosts

These rules apply to `REDIRECT_ALLOWED_HOSTS`:

- The value is a comma-separated list. The connector ignores spaces around entries, empty entries and duplicates.
- Each entry is a host name or an IP address, without scheme, port or path. An invalid entry stops the processor.
- Upper and lower case have the same meaning.
- The host name of a link must be equal to one entry. There are no wildcards. For example, the entry `example.com` does not allow `www.example.com`. Add each host name of your shop.
- If the value is not set, the connector checks no host.

## Features

For more information on each feature, use the link.

| Feature | Page |
|---|---|
| Get the payment methods of a cart | [Get Payment Method](../docs/GetPaymentMethod.md) |
| Get a payment | [Get Payment](../docs/GetPayment.md) |
| Create a payment (installment and pay by invoice) | [Create Payment](../docs/CreatePayment.md) |
| Create an express payment (without customer and address) | [Create Express Payment](../docs/CreateExpressPayment.md) |
| Copy the customer data and the address of an express payment to the cart | [Express Return](../docs/ExpressReturn.md) |
| Authorize a payment (with `waitForAuthorization: true`, waits up to 30 s for the authorization) | [Authorize Payment](../docs/AuthorizePayment.md) |
| Cancel a payment | [Cancel Payment](../docs/CancelPayment.md) |
| Capture a payment | [Capture Payment](../docs/CapturePayment.md) |
| Capture when the order changes to `Shipped` (`POST /extensions/order-shipped`, called by commercetools only) | [Capture on shipment state](../docs/CapturePayment.md#capture-on-shipment-state) |
| Refund a payment | [Refund Payment](../docs/RefundPayment.md) |

## Troubleshooting

If unexpected behavior occurs during integration, read the **App Logs** of the processor. The logs can show the cause of the error.

### Invalid settings

The processor checks its settings when it starts and each time it reads its configuration. If a value is not valid, the processor does not start. As a result, the deployment fails or every request of the connector fails. This includes the regular checkout. The **App Logs** then show `Invalid Environment Variables` with one or more of these codes:

| Code | Setting | Fix |
| --- | --- | --- |
| `InValidClientId`, `InvalidClientSecret`, `InvalidProjectKey` | `CTP_CLIENT_ID`, `CTP_CLIENT_SECRET`, `CTP_PROJECT_KEY` | Set the values of the connector API client. |
| `InvalidScope` | `CTP_SCOPES` | Set the scopes, separated by spaces, see `CTP_SCOPES` above. |
| `InvalidRegion`, `InvalidSessionUrl` | `CTP_REGION`, `CTP_SESSION_URL` | Use the region and Session API URL of your project, or remove the value to use the default. |
| `InvalidWebShopId` | `WEBSHOP_ID` or `API_PASSWORD` | Set both values from the easyCredit merchant portal. |
| `InvalidDebug` | `DEBUG` | Use `0` or `1`. |
| `InvalidWidgetEnabled`, `InvalidWidgetVisibility` | `WIDGET_ENABLED`, `WIDGET_VISIBILITY` | Use `0` or `1`, and `PDP_AND_CART`, `PDP` or `CART`. |
| `InvalidExpressButtonEnabled`, `InvalidExpressButtonVisibility` | `EXPRESS_BUTTON_ENABLED`, `EXPRESS_BUTTON_VISIBILITY` | Use `0` or `1`, and `PDP_AND_CART`, `PDP` or `CART`. This applies also to shops without express. |
| `InvalidInstallmentPaymentEnabled`, `InvalidBillPaymentEnabled` | `INSTALLMENT_PAYMENT_ENABLED`, `BILL_PAYMENT_ENABLED` | Use `0` or `1`. |
| `InvalidInstallmentPaymentExcludedProductTypes`, `InvalidBillPaymentExcludedProductTypes`, `InvalidInstallmentPaymentExcludedCustomLineItems`, `InvalidBillPaymentExcludedCustomLineItems` | The `*_EXCLUDED_*` lists | Use comma-separated entries of at least 2 characters out of `A-Z`, `a-z`, `0-9`, `_` and `-`. |
| `InvalidWebshopCacheTtl` | `WEBSHOP_CACHE_TTL` | Use a whole number from 0 to 3600. |
| `InvalidCaptureTrigger` | `CAPTURE_TRIGGER` | Use `API` or `CT_SHIPMENT_STATE`, or remove the value. |
| `InvalidRedirectAllowedHosts` | `REDIRECT_ALLOWED_HOSTS` | Use comma-separated host names without scheme, path or port, for example `shop.example.com,www.shop.example.com`. |

Invalid merchant amount limits do not stop the processor, see [Merchant amount limits](#merchant-amount-limits).
