# commercetools Frontend integration

This guide shows how a commercetools Frontend shop uses the easyCredit connector, from the product page to the refund. This guide is for developers who know commercetools Frontend (extensions, action controllers, Studio project configuration). TeamBank AG operates easyCredit. If your shop does not use commercetools Frontend, see [Shops without commercetools Frontend](#shops-without-commercetools-frontend).

The guide applies to the connector `1.2.0` and later, and to the npm package `@shopmacher/easy-credit-commercetools-component` `1.2.0` and later. The endpoint documents in this folder give the full rules of each API call. This guide links to them.

If your shop uses connector 1.0.x, read [From 1.0.x](../CHANGELOG.md#from-10x) first.

* [Terms](#terms)
* [Architecture](#architecture)
* [Configuration](#configuration)
* [Checkout session](#checkout-session)
* [Load the enabler](#load-the-enabler)
* [Show the payment methods](#show-the-payment-methods)
* [Widget on the product and cart page](#widget-on-the-product-and-cart-page)
* [Create the payment and redirect](#create-the-payment-and-redirect)
* [Return from easyCredit](#return-from-easycredit)
* [Labels and summary](#labels-and-summary)
* [Show the interest](#show-the-interest)
* [Authorize and create the order](#authorize-and-create-the-order)
* [Express checkout](#express-checkout)
* [Order recovery job](#order-recovery-job)
* [Find the used payment](#find-the-used-payment)
* [Capture](#capture)
* [Refund](#refund)
* [Test and go live](#test-and-go-live)
* [Troubleshooting](#troubleshooting)
* [Test notes](#test-notes)

Blocks with the title **Recommended pattern** show code that follows the connector contract. These patterns are not tested end to end in a shop. Before you go live, test these patterns in your project.

The snippets are TypeScript. Each snippet starts with a comment. The comment tells where the snippet runs and gives the example file name:

- **Browser:** code of your storefront.
- **BFF:** code of your Frontend extension (action controllers).

The shoppers of easyCredit are in Germany. Thus, the texts for the shopper in the snippets are German. At the first use of a text, a comment gives the English meaning.

The snippets show only the easyCredit part. They do not show the styling or the error UI of the shop. The BFF snippets use the global `fetch`, `btoa` and `AbortSignal.timeout`. These need Node.js 18 or later. commercetools Frontend supports Node.js 22.x for extensions, see [Extensions](https://docs.commercetools.com/frontend-development/extensions).

These names are placeholders for code of your shop:

| Placeholder | Meaning |
| --- | --- |
| `showError`, `showInfo` | Show a message to the shopper. |
| `callAction` | Calls a Frontend action from the browser. It returns the parsed response body of the action. If the action fails, it throws an error. The action names in this guide are `<namespace>/<action>`. |
| `createOrderFromCart` | The existing order creation of your shop (browser side). |
| `getShopCart`, `updateShopCart` | BFF side: read the cart of the shopper (or create a new cart) and update it, with the cart API of your extension. The BFF API client of this guide cannot update carts. Used only by [Express checkout](#express-checkout). |
| `goToPaymentStep` | Browser side: open the payment step and call `showEasyCreditPaymentMethods` again with the failed payment type and the message. Used only by [Authorize and create the order](#authorize-and-create-the-order). |

The Frontend SDK does not throw. Its `callAction` returns `{ isError: false, data }` or `{ isError: true, error }`, see [Frontend SDK](https://docs.commercetools.com/frontend-development/frontend-sdk). A `callAction` for this guide can wrap the SDK function:

```ts
// Browser. File easycredit-call-action.ts: callAction on the Frontend SDK. Import the SDK instance of your shop.
import { sdk } from './sdk';

export async function callAction<T>(actionName: string, payload?: unknown): Promise<T> {
  const response = await sdk.callAction<T>({ actionName, payload });
  if (response.isError) {
    throw response.error;
  }

  return response.data;
}
```

## Terms

| Term | Meaning |
| --- | --- |
| Processor | The API service of the connector. Its URL is the processor URL. |
| Enabler | The JavaScript library of the connector (class `Enabler`). The asset service of the connector serves it. The enabler creates the web components. |
| Web components | The checkout, label, summary, widget and express button components. They show easyCredit elements and call the processor from the browser. |
| BFF | The Frontend extension of the shop (action controllers). It calls the processor from the server. |
| EC, CT | Short forms of easyCredit and commercetools in the endpoint documents. |
| OMS | Order management system. A back-office system that processes orders, for example for shipment. |
| Cancel webhook | `GET /webhook/:paymentId/cancel` on the processor. It cancels an easyCredit payment that is not authorized. The shop calls the cancel webhook, or the browser of the shopper calls it through the cancel and denial links. |
| Authorize callback | After easyCredit authorizes a payment, easyCredit calls `GET /webhook/:paymentId/authorize` on the processor. The processor then sets the commercetools transaction to `Success`. |
| Booking notification | After easyCredit books a capture or a refund, easyCredit calls `GET /easycredit-notification` on the processor. The processor then completes the `Charge` or `Refund` transaction. See [Notification URL](#notification-url). |
| easyCredit status | The status of the easyCredit transaction, see the [easyCredit API definition](https://ratenkauf.easycredit.de/api/payment/v3/openapi). For what authorize does for each status, see [Authorize Payment](./AuthorizePayment.md#workflow). |
| `technicalTransactionId` | The TeamBank ID of the easyCredit transaction. The connector uses it for the calls to the easyCredit payment API. The connector stores it in the custom field `easyCreditTechnicalTransactionId` of the `Authorization` transaction. |
| `transactionId` | The functional ID of the easyCredit transaction, with 6 characters. The easyCredit merchant API (the API of the merchant portal) identifies a transaction by this ID, see the [easyCredit merchant API definition](https://partner.easycredit-ratenkauf.de/api/merchant/v3/openapi). The booking notification sends it as `vorgangskennung`. When you search for a transaction in the merchant portal, use this ID first. This guide does not describe the screens of the portal. |
| `interactionId` | The field of the commercetools `Authorization` transaction that holds the easyCredit `transactionId`. |
| Cart freeze | The connector freezes the cart when it authorizes a payment, with the commercetools strategy `SoftFreeze`. Until then, the connector does not freeze the cart. A frozen cart refuses most cart updates. See [Authorize Payment](./AuthorizePayment.md#workflow). |
| Checkout session | A session of the commercetools Session API for one cart. The browser sends its ID in the header `X-Session-Id`. See [Checkout session](#checkout-session). In this guide, "session" always means the checkout session. The Frontend session of commercetools Frontend is called "Frontend session data". |
| Attempt | One easyCredit payment of a cart: the commercetools payment, its `Authorization` transaction and the easyCredit transaction. Each click on the checkout or express button starts a new attempt. |
| Ends the attempt | The connector sets the `Authorization` transaction to `Failure` and releases the cart. The shopper must start a new attempt. See [Ends the attempt](./AuthorizePayment.md#ends-the-attempt). |
| Keeps the attempt | The `Authorization` transaction stays `Initial`, and a repeated call can succeed. See [Keeps the attempt](./AuthorizePayment.md#keeps-the-attempt). |
| Release the cart | The connector unfreezes a `Frozen` cart. It also removes the express placeholder address, if it is still on the cart, and the shipping method that the connector set. If another easyCredit payment of the cart is `Initial`, `Pending` or `Success`, the connector does not release the cart. See [Cart cleanup](./CancelPayment.md#cart-cleanup). |
| Live express cart | A cart whose current easyCredit payment has the custom field `easyCreditExpress` `true` and an `Authorization` transaction that is not `Failure`. See [Confirm page](#confirm-page). |
| Lock the checkout | After an express return, the shop shows only the review step. The shopper cannot change the address, the shipping method, the payment method or the discount codes. The shop keeps this state. The connector has no lock function. The lock is not a cart freeze. See [Confirm page](#confirm-page). |
| Go-live time | The time when a connector version first runs in production. The order recovery job uses it as its lower time limit. See [Order recovery job](#order-recovery-job). |
| Fail closed | If the connector cannot check a condition, it does not offer the payment type. |
| Post-deploy script | The script `postDeploy` in [connect.yaml](../connect.yaml). commercetools Connect runs it after a successful deployment, see [Automation scripts](https://docs.commercetools.com/connect/automation-scripts). It stores the processor URL, creates or updates the transaction custom type and the payment custom type. A deployment can show success even if this script failed, see [Verify the resource, not the status](https://docs.commercetools.com/certifications/deploy-marketplace-connector/deploy-a-connector-in-merchant-center). Thus, check the result of the script through the API. |
| In-flight payment | A payment that the shopper started before you deployed a new connector version, and that is not complete yet. |
| Order recovery job | A scheduled server job of your shop. It completes or cancels easyCredit payments that the checkout did not complete. See [Order recovery job](#order-recovery-job). |
| Reconcile | A manual check of refunds and captures in the easyCredit merchant portal. You correct the commercetools transaction states after the check. For refunds, see [Refund Payment](./RefundPayment.md#process). For captures, see [After a failed capture](./CapturePayment.md#after-a-failed-capture). |
| easyCredit merchant portal | The partner portal of easyCredit at `https://partner.easycredit-ratenkauf.de/portal`. The portal is in German: **Shopverwaltung** is the shop administration, and **Benachrichtigungs-URL** is the notification URL. |
| A/B test | For pay by invoice, the easyCredit label component shows one of several label variants. The component selects the variant at random and keeps it in the browser of the shopper. The component ignores a label text from the shop. A shop that renders its own invoice label is not part of this test. |

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>enabler and web components"] -- "X-Session-Id (checkout, summary, express)" --> P["Connector processor"]
  B -- "Frontend actions" --> F["Frontend extension (BFF)"]
  F -- "Bearer token" --> P
  F -- "Checkout session" --> S["commercetools Session API"]
  O["Back office<br/>(OMS, server job)"] -- "Bearer token" --> P
  P --> E["easyCredit API"]
  E -- "authorize callback,<br/>booking notification" --> P
  CT["commercetools API"] -- "API Extension<br/>(CT_SHIPMENT_STATE)" --> P
```

The browser calls the processor directly through the enabler. The processor allows requests from all origins (CORS), so you do not have to configure an origin. The calls in this table send the checkout session ID in the header `X-Session-Id`. The widget and label component are the exception. These two components call `GET /operations/widget-enabled` without custom headers. Thus the browser sends no CORS preflight:

| Call | Used by |
| --- | --- |
| `GET /payments/payment-method/:cartId` | checkout component |
| `POST /payments` | checkout component |
| `GET /payments/:paymentId` | summary component |
| `GET /operations/widget-enabled` | widget, label and express button component (no checkout session necessary) |
| `GET /payments/express/payment-method` | express button component in the cart (`CART`), with the checkout session of the cart |
| `POST /payments/express` | express button component on click: on the product page with the checkout session that `prepareCart` returns, in the cart with the checkout session of the cart |

The BFF also sends two calls with `X-Session-Id`: `POST /payments/express/:paymentId/return`, see [Express return](#express-return), and `GET /payments/:paymentId`, see [Show the interest](#show-the-interest).

The BFF and the back office call the processor with a commercetools OAuth access token (`Authorization: Bearer <token>`):

| Call | Caller | Token |
| --- | --- | --- |
| `POST /payments/:paymentId/authorize` | BFF, order recovery job | any active token with at least one scope |
| `POST /payments/:paymentId/capture` | back office | see [Back-office API client](#back-office-api-client) |
| `POST /payments/:paymentId/refund` | back office | see [Back-office API client](#back-office-api-client) |

With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, commercetools also calls `POST /extensions/order-shipped`. This call uses a secret that the connector derives from `API_PASSWORD`, see [Capture on shipment state](./CapturePayment.md#capture-on-shipment-state).

The cancel webhook needs no authentication. Keep each token on the server. Do not send a token to the browser.

### Shops without commercetools Frontend

This guide uses commercetools Frontend, but the flow does not need commercetools Frontend. The actions of this guide are server routes of a BFF. If your shop uses a different stack, map each action to a server route of your stack, for example a Next.js route handler. `request.sessionData` in the snippets is the server-side session data of the shopper. Keep this data in the session store of your stack. Keep these rules:

- Keep each access token on the server.
- Send only the checkout session ID to the browser.
- Send the same calls to the processor, in the same order.

<br />

## Configuration

The integration uses three commercetools API clients. Do not confuse them:

| API client | Used by | Calls | Where to set it |
| --- | --- | --- | --- |
| Connector API client | the processor | its own calls to commercetools | `CTP_CLIENT_ID`, `CTP_CLIENT_SECRET`, `CTP_SCOPES` in the connector deployment |
| BFF API client | the storefront BFF | session, cart read, authorize | the project configuration of your Frontend project |
| Back-office API client | your OMS, fulfilment system or server jobs | capture, refund, order recovery job | your back-office system |

### Connector deployment

Deploy the connector with commercetools Connect. Set the required variables of the processor, see [Deploy and upgrade](../README.md#deploy-and-upgrade). For pay by invoice, also set `BILL_PAYMENT_ENABLED=1`. To show the widget only on the product page or only in the cart, set `WIDGET_VISIBILITY` to `PDP` or `CART`. See [Widget on the product and cart page](#widget-on-the-product-and-cart-page).

The [processor README](../processor/README.md#configure-processor-settings) lists all variables with example values. [Get Payment Method](./GetPaymentMethod.md#payment-type-availability) gives the full availability rules and limits.

For express checkout, also set `EXPRESS_BUTTON_ENABLED=1` and, if necessary, `EXPRESS_BUTTON_VISIBILITY`, see [Configure processor settings](../processor/README.md#configure-processor-settings).

The post-deploy script creates the payment custom type (`PAYMENT_CUSTOM_TYPE_KEY`). The type holds the express flags and the capture error field. Express needs this type. Thus, redeploy an existing deployment before the first express payment. Until you redeploy, the express endpoints answer `503 ExpressNotConfigured`, see [Stored express flag](./CreateExpressPayment.md#stored-express-flag). Express redirect links must be absolute `http` or `https` URLs. Set `REDIRECT_ALLOWED_HOSTS` to the hosts of your storefront, see [Redirect links](./CreatePayment.md#redirect-links).

Read the processor URL and the asset URL from `applications[*].url` of [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment). The application `processor` has the processor URL. The application `assets` has the asset URL. The post-deploy script also stores the processor URL in the custom object with the container `easycredit-connector` and the key `easycredit-connector-url`.

commercetools Connect serves the asset application. The connector does not set the HTTP headers of this application. The commercetools documentation does not describe the CORS headers of this application. An `import()` from another origin needs CORS headers. A classic `<script>` element does not. Before you go live, do these checks on the domain of your storefront:

1. If your shop sends a Content Security Policy, allow the asset origin in `script-src`. The components load the easyCredit web components, images and data from `https://ratenkauf.easycredit.de`. Allow this origin in `script-src`, `img-src` and `connect-src`. Allow the processor origin in `connect-src`.
2. Load the enabler with `import()` from the asset URL, as in [Load the enabler](#load-the-enabler). Check that the browser console shows no CORS or CSP error.
3. If the `import()` fails because of CORS, load the UMD bundle with a classic `<script>` element (option 2 in [Load the enabler](#load-the-enabler)).

### Notification URL

easyCredit completes captures and refunds asynchronously. After that, easyCredit calls the booking notification of the processor:

- URL: `<PROCESSOR_URL>/easycredit-notification`. easyCredit adds the `transactionId` as the query parameter `vorgangskennung`.
- Method: `GET`. The endpoint needs no authentication. The endpoint does not trust the request. It reads the transaction again from easyCredit.
- Response: `204`.

Register this URL in the [easyCredit merchant portal](https://partner.easycredit-ratenkauf.de/portal/shopverwaltung). Go to Administration > **Shopverwaltung** (shop administration). Click your webshop ID. Enter the URL in the field **Benachrichtigungs-URL** (notification URL).

![register notification url](./assets/notification-url.png)

For what the processor does with a notification, see [Refund Payment](./RefundPayment.md#handling-notification).

Without this URL, `Charge` and `Refund` transactions stay `Pending`. In that case, only two actions complete these transactions: a later capture or refund request of the same payment, or a manual call of the notification URL.

### Studio project configuration

The shop needs the processor URL and the asset URL of the deployed connector. The connector does not read these values. Add them to the project configuration schema of your shop. The BFF snippets in this guide read these keys from the project configuration. All key names are examples:

| Key | Value |
| --- | --- |
| `EASYCREDIT_CONNECTOR_PROCESSOR_URL` | processor URL |
| `EASYCREDIT_CONNECTOR_ASSET_URL` | asset URL |
| `EASYCREDIT_BFF_CLIENT_ID`, `EASYCREDIT_BFF_CLIENT_SECRET` | BFF API client |
| `EASYCREDIT_CT_AUTH_URL`, `EASYCREDIT_CT_API_URL`, `EASYCREDIT_CT_PROJECT_KEY` | commercetools auth URL, API URL and project key |
| `EASYCREDIT_CT_SESSION_URL` | commercetools Session API URL |
| `EASYCREDIT_CHECKOUT_APPLICATION_KEY` | key of a Checkout application (optional) |

Add the keys to the project schema in the Studio. Then enter the values for each Studio environment. See [Manage project configuration](https://docs.commercetools.com/frontend-development/api-hub-configuration). This example shows the two connector URLs and the client secret:

```json
{
  "schema": [
    {
      "name": "easyCredit connector",
      "fields": [
        { "label": "Processor URL", "field": "EASYCREDIT_CONNECTOR_PROCESSOR_URL", "type": "string", "required": true },
        { "label": "Asset URL", "field": "EASYCREDIT_CONNECTOR_ASSET_URL", "type": "string", "required": true },
        { "label": "BFF client secret", "field": "EASYCREDIT_BFF_CLIENT_SECRET", "type": "encrypted", "required": true }
      ]
    }
  ]
}
```

Add the other keys of the table as `string` fields. The commercetools documentation tells you to use the type `encrypted` for secret credentials. Use this type for `EASYCREDIT_BFF_CLIENT_SECRET`. Do not use it for the other keys, because encryption makes the extension slower. Do not give the client secret to a Frontend component or a data source. The extension reads it on the server.

The browser gets the two connector URLs through the action `project/getEasyCreditSettings`, see [Register the actions](#register-the-actions).

### Checkout application

If commercetools Checkout is not enabled in your project, the connector does not need commercetools Checkout. In that case, the key of a Checkout application (`metadata.applicationKey` in the Session API body) is optional. The processor does not read the session metadata. It checks only that the session is `ACTIVE` and has a cart. See [Test notes](#test-notes).

If commercetools Checkout is enabled in your project, the Session API can check the key. In that case, we recommend that your shop sends the key of its real Checkout application. This case is not tested, see [Test notes](#test-notes). See [Connectors and Applications](https://docs.commercetools.com/checkout/connectors-and-applications#applications).

### BFF API client

> **Recommended pattern**
>
> - Create a dedicated API client for the easyCredit calls of the BFF. Give this API client these scopes:
>   - `manage_sessions`: the BFF creates the checkout session.
>   - `view_orders`: the BFF reads the cart and its payments. The expansion of `paymentInfo.payments[*]` needs only the scope of the cart, see [Reference Expansion](https://docs.commercetools.com/api/general-concepts#reference-expansion).
> - Authorize needs only an active token with at least one scope, see [Authorize Payment](./AuthorizePayment.md#conditions). A BFF that does not capture or refund does not need `manage_payments`.
> - If your BFF calls refund or capture, its API client also needs one of these scopes: `manage_payments`, `manage_checkout_payment_intents` or `manage_project`. See [Back-office API client](#back-office-api-client). Without one of them, the processor returns `403 insufficient_scope`. A commercetools API client keeps the scopes that it had at creation. Thus, create a new client with these scopes.
> - Cache the token until it expires. commercetools Frontend stops external calls of an extension after 8 seconds ([Extensions](https://docs.commercetools.com/frontend-development/extensions)). A new token for each call uses part of that time.

### Back-office API client

Capture and refund need a token with one of the scopes `manage_payments`, `manage_checkout_payment_intents` or `manage_project`, see [Capture Payment](./CapturePayment.md#conditions) and [Refund Payment](./RefundPayment.md#api-endpoint). Use an API client of your back office for these calls. The [order recovery job](#order-recovery-job) needs `manage_orders` and `view_payments`. Do not give these tokens to the storefront.

### Shared BFF helpers

All BFF actions in this guide import these helpers:

```ts
// BFF. File easycredit-bff.ts: configuration, token and payment helpers for all easyCredit actions.
import type { Cart, Payment, TransactionState } from '@commercetools/platform-sdk';
import type { ActionContext, Request, Response } from '@frontastic/extension-types';

export type EasyCreditBffConfig = {
  processorUrl: string;
  assetUrl: string;
  authUrl: string; // for example https://auth.<region>.commercetools.com
  apiUrl: string; // for example https://api.<region>.commercetools.com
  sessionUrl: string; // for example https://session.<region>.commercetools.com
  projectKey: string;
  checkoutApplicationKey?: string;
  clientId: string;
  clientSecret: string;
};

// The processor does not accept a double slash, so remove a trailing slash.
const withoutTrailingSlash = (url: unknown): string => String(url ?? '').replace(/\/+$/, '');

export function getEasyCreditBffConfig(actionContext: ActionContext): EasyCreditBffConfig {
  const config = actionContext.frontasticContext?.projectConfiguration ?? {};

  return {
    processorUrl: withoutTrailingSlash(config.EASYCREDIT_CONNECTOR_PROCESSOR_URL),
    assetUrl: withoutTrailingSlash(config.EASYCREDIT_CONNECTOR_ASSET_URL),
    authUrl: config.EASYCREDIT_CT_AUTH_URL,
    apiUrl: config.EASYCREDIT_CT_API_URL,
    sessionUrl: config.EASYCREDIT_CT_SESSION_URL,
    projectKey: config.EASYCREDIT_CT_PROJECT_KEY,
    checkoutApplicationKey: config.EASYCREDIT_CHECKOUT_APPLICATION_KEY,
    clientId: config.EASYCREDIT_BFF_CLIENT_ID,
    clientSecret: config.EASYCREDIT_BFF_CLIENT_SECRET,
  };
}

let cachedToken: { value: string; expiresAt: number } | undefined;

export async function getBffToken(config: EasyCreditBffConfig): Promise<string> {
  // Keep a margin of 60 s, so that a token does not expire during a call.
  if (cachedToken && cachedToken.expiresAt - 60_000 > Date.now()) {
    return cachedToken.value;
  }

  const response = await fetch(`${config.authUrl}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!response.ok) {
    throw new Error(`Token request failed with status ${response.status}`);
  }

  const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: access_token, expiresAt: Date.now() + expires_in * 1000 };

  return access_token;
}

// The cart ID of the shopper. Change this if your shop keeps the cart ID in a different place.
export function getCartId(request: Request): string | undefined {
  return request.sessionData?.cartId;
}

export function noCartResponse(request: Request): Response {
  return { statusCode: 400, body: JSON.stringify({ message: 'No cart' }), sessionData: request.sessionData };
}

// Reads the cart with its full commercetools payments.
export async function getCart(config: EasyCreditBffConfig, token: string, cartId: string): Promise<Cart> {
  const response = await fetch(
    `${config.apiUrl}/${config.projectKey}/carts/${cartId}?expand=${encodeURIComponent('paymentInfo.payments[*]')}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (!response.ok) {
    throw new Error(`Cart request failed with status ${response.status}`);
  }

  return (await response.json()) as Cart;
}

export function getPayments(cart: Cart): Payment[] {
  return (cart.paymentInfo?.payments ?? []).flatMap((reference) => (reference.obj ? [reference.obj] : []));
}

export async function getCartPayments(config: EasyCreditBffConfig, token: string, cartId: string): Promise<Payment[]> {
  return getPayments(await getCart(config, token, cartId));
}

export function isEasyCreditPayment(payment: Payment): boolean {
  return payment.paymentMethodInfo.paymentInterface?.toLowerCase() === 'easycredit';
}

// The current attempt: the easyCredit payment with the latest createdAt.
export function findNewestEasyCreditPayment(payments: Payment[]): Payment | undefined {
  return payments
    .filter(isEasyCreditPayment)
    .reduce<Payment | undefined>(
      (newest, payment) => (!newest || payment.createdAt > newest.createdAt ? payment : newest),
      undefined,
    );
}

export function isInvoice(payment: Payment): boolean {
  // BILL_PAYMENT is invoice. All other values (for example easycredit) are installment.
  return payment.paymentMethodInfo.method === 'BILL_PAYMENT';
}

// The Authorization transaction that counts. If the cart total of an express payment changes, the connector replaces
// the transaction: the old one becomes Failure, the new one is Initial. See ExpressReturn.md, "Shipping costs and amount sync".
export function getAuthorizationState(payment: Payment | undefined): TransactionState | undefined {
  const authorizations = (payment?.transactions ?? []).filter(({ type }) => type === 'Authorization');

  return (authorizations.find(({ state }) => state !== 'Failure') ?? authorizations[0])?.state;
}

// A live express cart: the current attempt is an express payment that did not fail.
// A cancelled or declined express attempt is Failure, so it does not lock the regular checkout.
export function isLiveExpressPayment(payment: Payment | undefined): boolean {
  const state = getAuthorizationState(payment);

  return payment?.custom?.fields?.easyCreditExpress === true && state !== undefined && state !== 'Failure';
}
```

The expand `paymentInfo.payments[*]` returns the full commercetools payments of the cart.

### Register the actions

The browser calls the BFF actions by the name `<namespace>/<action>`. Register the actions in the `actions` export of your extension. This is an example. Add the actions to the namespaces that your extension already has:

```ts
// BFF. File index.ts of the extension (example).
import type { ExtensionRegistry } from '@frontastic/extension-types';
import { authorizeEasyCreditPayment } from './authorizeEasyCreditPayment';
import { cancelEasyCreditPayment } from './cancelEasyCreditPayment';
import { expressReturnEasyCreditPayment } from './expressReturnEasyCreditPayment';
import { getEasyCreditInterest } from './getEasyCreditInterest';
import { getEasyCreditPayment } from './getEasyCreditPayment';
import { getEasyCreditSession } from './getEasyCreditSession';
import { getEasyCreditSettings } from './getEasyCreditSettings';
import { prepareExpressCart } from './prepareExpressCart';

export default {
  actions: {
    cart: {
      getEasyCreditSession,
      getEasyCreditPayment,
      getEasyCreditInterest,
      authorizeEasyCreditPayment,
      cancelEasyCreditPayment,
      prepareExpressCart,
      expressReturnEasyCreditPayment,
    },
    project: { getEasyCreditSettings },
  },
} as ExtensionRegistry;
```

The settings action gives the two connector URLs to the browser:

```ts
// BFF. File getEasyCreditSettings.ts. Action "project/getEasyCreditSettings": the connector URLs for the browser.
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import { getEasyCreditBffConfig } from './easycredit-bff';

export async function getEasyCreditSettings(request: Request, actionContext: ActionContext): Promise<Response> {
  const { processorUrl, assetUrl } = getEasyCreditBffConfig(actionContext);

  return { statusCode: 200, body: JSON.stringify({ processorUrl, assetUrl }), sessionData: request.sessionData };
}
```

### Page containers

The snippets mount the components into these elements. Render these elements in your pages. The IDs are examples. The snippets use these IDs:

```html
<!-- Payment step: one label and one form for each payment type -->
<div id="easycredit-checkout-label"></div>
<div id="easycredit-checkout"></div>
<div id="easycredit-bill-checkout-label"></div>
<div id="easycredit-bill-checkout"></div>

<!-- Review step -->
<div id="easycredit-summary"></div>

<!-- Product page and cart page -->
<div id="easycredit-widget"></div>

<!-- Express button: product page and cart page. Not inside a <form>. -->
<div id="easycredit-express-pdp"></div>
<div id="easycredit-express-cart"></div>
```

<br />

## Checkout session

The checkout component and the summary component send the checkout session ID in the header `X-Session-Id`. The processor accepts only an active session that has a cart. If the session is missing, not valid or expired, the processor returns `401 invalid_token`.

`GET /operations/widget-enabled` needs no session. It returns `isEnabled`, `webShopId`, `paymentTypes`, `amountLimits`, `expressButtonEnabled` and `expressButtonVisibility`. The widget and the label component use only this endpoint. On the product page, the express button also uses only this endpoint to mount. There, the button adds `?productTypeId=` to the call. A click on the button needs a session, see [Express button component](./WebComponents.md#express-button-component).

The BFF creates the session with the commercetools Session API: `POST https://session.<region>.commercetools.com/<projectKey>/sessions`. The body contains the cart ID (`cart.cartRef.id`). The key of a Checkout application (`metadata.applicationKey`) is optional, see [Checkout application](#checkout-application). The token needs the scope `manage_sessions`. The response contains the session `id` and `expiryAt`. See [Create Checkout Sessions](https://docs.commercetools.com/checkout/installing-checkout#create-checkout-sessions).

A session belongs to one cart and has an expiry time (`expiryAt`). The action below keeps the session ID in the Frontend session data. If the cart ID changes or the session expires, the action creates a new session. The browser gets only the session ID.

```ts
// BFF. File getEasyCreditSession.ts. Action "cart/getEasyCreditSession": returns { sessionId } for the cart of the shopper.
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  type EasyCreditBffConfig,
  getBffToken,
  getCartId,
  getEasyCreditBffConfig,
  noCartResponse,
} from './easycredit-bff';

export type StoredSession = { cartId: string; sessionId: string; expiresAt: number };

async function createCheckoutSession(config: EasyCreditBffConfig, cartId: string): Promise<StoredSession> {
  const response = await fetch(`${config.sessionUrl}/${config.projectKey}/sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await getBffToken(config)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cart: { cartRef: { id: cartId } },
      ...(config.checkoutApplicationKey && { metadata: { applicationKey: config.checkoutApplicationKey } }),
    }),
  });

  if (!response.ok) {
    throw new Error(`Session request failed with status ${response.status}`);
  }

  const session = (await response.json()) as { id: string; expiryAt: string };

  return { cartId, sessionId: session.id, expiresAt: new Date(session.expiryAt).getTime() };
}

// The stored session of the cart, or a new session. The express actions also use it.
export async function getCheckoutSession(
  request: Request,
  config: EasyCreditBffConfig,
  cartId: string,
): Promise<StoredSession> {
  const session: StoredSession | undefined = request.sessionData?.easyCreditSession;
  // Use a new session for a new cart, and one minute before the old session expires.
  if (!session || session.cartId !== cartId || session.expiresAt - 60_000 < Date.now()) {
    return createCheckoutSession(config, cartId);
  }

  return session;
}

export async function getEasyCreditSession(request: Request, actionContext: ActionContext): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const session = await getCheckoutSession(request, getEasyCreditBffConfig(actionContext), cartId);

  return {
    statusCode: 200,
    body: JSON.stringify({ sessionId: session.sessionId }),
    sessionData: { ...request.sessionData, easyCreditSession: session },
  };
}
```

<br />

## Load the enabler

The asset URL of the connector serves the enabler as an ES module and as a UMD bundle.

**Option 1: ES module.** Import `<ASSET_URL>/connector-enabler.es.js`. In a bundler such as webpack, add `/* webpackIgnore: true */`. Then the bundler does not try to resolve the URL at build time.

```ts
// Browser. File easycredit-enabler.ts: loads the enabler from the asset URL.
import type { WebComponent } from '@shopmacher/easy-credit-commercetools-component';
import { callAction } from './easycredit-call-action';

type ConnectorUrls = { processorUrl: string; assetUrl: string };

let connectorUrls: Promise<ConnectorUrls> | undefined;

// Reads the connector URLs once from the project configuration, see "Register the actions".
export function getConnectorUrls(): Promise<ConnectorUrls> {
  connectorUrls ??= callAction<ConnectorUrls>('project/getEasyCreditSettings').catch((error: unknown) => {
    connectorUrls = undefined; // Try again on the next call.
    throw error;
  });

  return connectorUrls;
}

// Creates an enabler for one session.
export async function createEnabler(sessionId: string): Promise<WebComponent> {
  const { processorUrl, assetUrl } = await getConnectorUrls();
  const { Enabler } = await import(/* webpackIgnore: true */ `${assetUrl}/connector-enabler.es.js`);

  return new Enabler({ processorUrl, sessionId });
}
```

Install the npm package `@shopmacher/easy-credit-commercetools-component@^1.2.0` as a development dependency. The package gives the types. The `import type` lines add no code to the bundle. The package exports these types:

- `WebComponent`: the type of the enabler object. The class `Enabler` implements this type.
- `CheckoutComponent`: the type of a checkout component.
- `CheckoutComponentOptions`, `PaymentType` and the options of the other components.

**Option 2: classic script.** Load `<ASSET_URL>/connector-enabler.umd.js` with a classic `<script>` element. This bundle sets `window.Connector.Enabler`. This global is the same class as `Enabler` from the ES module. The snippets in [Web Components](./WebComponents.md) use the name `Enabler`. With this bundle, use `window.Connector.Enabler` for that name.

```html
<script src="<ASSET_URL>/connector-enabler.umd.js"></script>
<script>
  const enabler = new window.Connector.Enabler({ processorUrl: '<PROCESSOR_URL>', sessionId: '<SESSION_ID>' });
</script>
```

Do not load the ES bundle with `<script type="module" src="...">`. That bundle sets no global, so the page cannot get the `Enabler`. Import the bundle instead, as in option 1.

We recommend that you load the enabler from the asset URL, not from a fixed npm version. The asset URL always serves the enabler of the deployed connector version. Thus the enabler and the processor always have the same version, even during a rollout.

<br />

## Show the payment methods

Build one checkout component for each payment type, `INSTALLMENT_PAYMENT` and `BILL_PAYMENT`. Call `isAvailable?.()` before you show an option. If the method does not exist, treat the payment type as not available. Only a 1.0.x enabler has no `isAvailable`. The asset URL serves a 1.0.x enabler only before the deploy of an upgrade from 1.0.x, and after a rollback to 1.0.x.

The snippet imports `getCheckoutOptions` from `easycredit-checkout-options.ts`. This file is in [Create the payment and redirect](#create-the-payment-and-redirect).

```ts
// Browser. File easycredit-payment-step.ts: payment step of the checkout.
import type {
  CheckoutComponent,
  CheckoutComponentOptions,
  PaymentType,
  WebComponent,
} from '@shopmacher/easy-credit-commercetools-component';
import { type EasyCreditCustomer, getCheckoutOptions } from './easycredit-checkout-options';
import { createEnabler } from './easycredit-enabler';
import { callAction } from './easycredit-call-action';

const PAYMENT_METHODS: Array<{ paymentType: PaymentType; elementId: string }> = [
  { paymentType: 'INSTALLMENT_PAYMENT', elementId: 'easycredit-checkout' },
  { paymentType: 'BILL_PAYMENT', elementId: 'easycredit-bill-checkout' },
];

// Returns the shown components by payment type. Hide the options of all other payment types.
export async function mountPaymentMethods(
  enabler: WebComponent,
  checkoutOptions: Omit<CheckoutComponentOptions, 'paymentType'>,
  // Optional. The alert goes only to the component of this payment type.
  failed?: { alert: string; paymentType: PaymentType },
): Promise<Partial<Record<PaymentType, CheckoutComponent>>> {
  const [labelBuilder, checkoutBuilder] = await Promise.all([
    enabler.createLabelBuilder(),
    enabler.createCheckoutBuilder(),
  ]);

  const shown: Partial<Record<PaymentType, CheckoutComponent>> = {};

  for (const { paymentType, elementId } of PAYMENT_METHODS) {
    // Remove the content of an earlier run first, so that no old form stays on the page.
    document.getElementById(`${elementId}-label`)?.replaceChildren();
    document.getElementById(elementId)?.replaceChildren();

    const checkoutComponent = checkoutBuilder.build({
      ...checkoutOptions,
      paymentType,
      ...(failed?.paymentType === paymentType ? { alert: failed.alert } : {}),
    });

    // A 1.0.x component has no isAvailable(), for example after a rollback. Treat that as "not available".
    const isAvailable = (await checkoutComponent.isAvailable?.().catch(() => false)) ?? false;
    if (!isAvailable) {
      continue;
    }

    labelBuilder.build({ paymentType }).mount(`#${elementId}-label`);
    try {
      await checkoutComponent.mount(`#${elementId}`);
    } catch (error) {
      console.error(`Cannot mount ${paymentType}`, error);
    }

    shown[paymentType] = checkoutComponent;
  }

  return shown;
}

// Call this when the payment step opens, and again when the cart total, an address or the cart ID changes.
export async function showEasyCreditPaymentMethods(
  cartId: string,
  customer: EasyCreditCustomer,
  failed?: { alert: string; paymentType: PaymentType },
): Promise<Partial<Record<PaymentType, CheckoutComponent>>> {
  const { sessionId } = await callAction<{ sessionId: string }>('cart/getEasyCreditSession');
  const enabler = await createEnabler(sessionId);

  return mountPaymentMethods(enabler, getCheckoutOptions(cartId, customer), failed);
}
```

`customer` comes from the account data of your shop:

- `isLoggedIn`: the shopper is logged in.
- `createdAt`: the `createdAt` value of the commercetools customer, an ISO date and time.
- `numberOfOrders`: the number of earlier orders of the customer, for example from your order query.

For a guest, use `{ isLoggedIn: false, numberOfOrders: 0 }`.

When one of these values changes, run `showEasyCreditPaymentMethods` again:

- the cart total (the limits are different for each payment type)
- the billing or shipping address
- the cart ID

**Addresses.** For both payment types, the billing address and the shipping address must be in Germany. The two addresses must also be identical, including the e-mail, the phone number and the mobile number. For pay by invoice, this rule applies to every shipping address of the cart. Thus, copy the e-mail and the phone of a guest to both addresses. For the list of fields, see [Payment type availability](./GetPaymentMethod.md#payment-type-availability).

<a id="restart-after-a-failed-authorization"></a>**Restart after a failed authorization.** Authorization can refuse a cart that changed after Create Payment. Examples: `400 AddressChangedAfterApproval` after an address change, `400 AmountMismatch` after a change of the total, or a cart validation code that sets the transaction to `Failure`. In these cases, the connector [ends the attempt](./AuthorizePayment.md#ends-the-attempt): the commercetools transaction is `Failure`. Then do these steps:

- Do not create the order.
- Send the shopper back to the payment step.
- Show the error `message`.
- Let the shopper start the easyCredit payment again. To do this, call `showEasyCreditPaymentMethods` again. As the last argument, pass the payment type that failed and the message.

Only the component of that payment type gets the `alert`, above its checkout form. The sample in [Authorize and create the order](#authorize-and-create-the-order) shows the call. For other `4xx` errors, the sample shows an error with its own text, because the `message` of these errors can be technical.

`isAvailable()` tells you whether to show the option. Some errors show the option with an alert in the checkout component. Call `isAvailable()` before `mount()`. For the hidden and alert cases and the exceptions of `mount()`, see [Availability](./WebComponents.md#availability).

<br />

## Widget on the product and cart page

The widget shows the easyCredit offer for an amount. For its settings, `mount()` and the payment types it shows, see [Widget component](./WebComponents.md#widget-component). Pass `placement` on both pages, as in the calls below, see [Placement](./WebComponents.md#placement). The widget needs no session. Thus, use an enabler with an empty `sessionId` only for the widget.

```ts
// Browser. File easycredit-widget.ts: product page or cart page. The price is a commercetools Money value.
import { createEnabler } from './easycredit-enabler';

// Resolves with the result of mount(), see Widget component in WebComponents.md.
// Abort the signal when the price changes or the page closes. Then a slow earlier call cannot mount an old amount.
export async function mountWidget(
  price: { centAmount: number; fractionDigits: number },
  signal?: AbortSignal,
  placement?: 'PDP' | 'CART', // Optional. Without it, the widget guesses from the page path.
): Promise<boolean> {
  // The widget needs no session. Use this enabler only for the widget.
  const enabler = await createEnabler('');
  const widgetBuilder = await enabler.createWidgetBuilder();

  const container = document.getElementById('easycredit-widget');
  if (signal?.aborted || !container) {
    return false;
  }

  // easyCredit reads the amount only when the widget renders, so mount again after a price change.
  // mount() replaces the widget of an earlier mount.
  const shown = await widgetBuilder
    .build({ amount: price.centAmount / 10 ** price.fractionDigits, placement })
    .mount(container);
  container.hidden = !shown;

  return shown;
}
```

`amount` is in EUR major units, for example `599.9`.

**Product page.** Mount the widget with the price of the selected variant, `variant.discountedPrice ?? variant.price` (`Variant` and `Cart` of the commercetools Frontend types). The express button uses the same price, see [Show the express button](#show-the-express-button):

```ts
// Browser. Product page.
const controller = new AbortController();
await mountWidget(variant.discountedPrice ?? variant.price, controller.signal, 'PDP');
```

**Placeholder.** On the first page view, the widget can take several seconds to show. Show a placeholder, for example a skeleton with the height of the widget, until `mountWidget` resolves. Then remove the placeholder.

**Cart page.** When the cart has loaded and when the cart total changes, call `mountWidget(cart.sum, signal, 'CART')`. Also use `'CART'` where the cart summary shows on the checkout page. Before each call, abort the signal of the previous call. Some shops report a total of 0 while the cart loads, and `mount()` then resolves `false`. Do not treat this result as an empty cart.

<br />

## Create the payment and redirect

Each easyCredit checkout form has its own submit button. The shopper selects a payment type in the form of that type and clicks its button. The checkout component of that type then sends `POST /payments`. Each component handles only the submit of its own form. On success, `onSuccess` gets the `redirectUrl` of the easyCredit page.

Your shop can also start the payment from its own button, for example "Continue". Keep the components that `mountPaymentMethods` returns. Then call `submit()` on the component of the selected type, for example `shown[selectedPaymentType]?.submit()`. `submit()` sends the request immediately. The method does not check the easyCredit form.

```ts
// Browser. File easycredit-checkout-options.ts: options of the checkout components.
import type { CheckoutComponentOptions } from '@shopmacher/easy-credit-commercetools-component';

export type EasyCreditCustomer = { isLoggedIn: boolean; createdAt?: string; numberOfOrders: number };

export function getCheckoutOptions(
  cartId: string,
  customer: EasyCreditCustomer,
): Omit<CheckoutComponentOptions, 'paymentType'> {
  const checkoutUrl = window.location.origin + window.location.pathname;

  return {
    cartId,
    // The shop routes the step parameter itself. The names are examples.
    redirectLinks: {
      urlSuccess: `${checkoutUrl}?step=review`,
      urlCancellation: `${checkoutUrl}?step=payment&status=cancelled`,
      urlDenial: `${checkoutUrl}?step=payment&status=denied`,
    },
    // The connector sends these values to easyCredit without a change.
    customerRelationship: {
      customerStatus: customer.isLoggedIn && customer.numberOfOrders > 0 ? 'EXISTING_CUSTOMER' : 'NEW_CUSTOMER',
      customerSince: customer.createdAt?.slice(0, 10), // format yyyy-MM-dd
      numberOfOrders: customer.numberOfOrders,
    },
    // "The payment could not be started. Please try again."
    onError: () => showError('Die Zahlung konnte nicht gestartet werden. Bitte versuchen Sie es erneut.'),
    // Go to the easyCredit page.
    onSuccess: (response) => window.location.replace(response.redirectUrl),
  };
}
```

`customerRelationship` tells easyCredit about the shopper. The connector does not check or change this value. Send `customerSince` in the format `yyyy-MM-dd`. The allowed `customerStatus` values are `NEW_CUSTOMER`, `EXISTING_CUSTOMER` and `PREMIUM_CUSTOMER`. Your shop decides which value applies. The snippet shows one possible rule.

**Cart freeze.** While the easyCredit page is open, the shopper can change the cart. Authorization fails a changed cart. See [Cart freeze](./CreatePayment.md#cart-freeze) and [Restart after a failed authorization](#restart-after-a-failed-authorization).

**Switching in the shop.** To switch to the other easyCredit type, call Create Payment again, see [Switching in the shop checkout](./CreatePayment.md#switching-in-the-shop-checkout). To switch to a payment method that is not easyCredit, cancel the `Initial` easyCredit payment. Call the cancel webhook from the BFF. See [Switching to another payment method](./CancelPayment.md#switching-to-another-payment-method).

The sample below returns `inReview` if a payment of the cart is `Pending` or `Success`, or if the cancel webhook refuses with `400 TransactionIsAuthorized` or `400 PaymentInProgress`. In that case, do not cancel. Do not let the shopper select a different payment method for this cart. Tell the shopper that easyCredit still checks the payment. The [order recovery job](#order-recovery-job) completes the payment.

```ts
// BFF. File cancelEasyCreditPayment.ts. Action "cart/cancelEasyCreditPayment": call it before the shopper pays with a method that is not easyCredit.
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  findNewestEasyCreditPayment,
  getBffToken,
  getCartId,
  getCartPayments,
  getEasyCreditBffConfig,
  isEasyCreditPayment,
  noCartResponse,
} from './easycredit-bff';

// inReview: easyCredit can still authorize a payment of the cart. The shopper must not switch the payment method.
export type CancelResult =
  | { status: 'cancelled' }
  | { status: 'none' }
  | { status: 'inReview' }
  | { status: 'failed'; httpStatus: number };

export async function cancelEasyCreditPayment(request: Request, actionContext: ActionContext): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const config = getEasyCreditBffConfig(actionContext);
  const payments = await getCartPayments(config, await getBffToken(config), cartId);
  const respond = (result: CancelResult): Response => ({
    statusCode: 200,
    body: JSON.stringify(result),
    sessionData: request.sessionData,
  });

  // Pending: the authorization request is at easyCredit. Success: easyCredit authorized the payment.
  // Never cancel these payments. The order recovery job completes them.
  const inReview = payments.some(
    (payment) =>
      isEasyCreditPayment(payment) &&
      payment.transactions.some(
        ({ type, state }) => type === 'Authorization' && (state === 'Pending' || state === 'Success'),
      ),
  );
  if (inReview) {
    return respond({ status: 'inReview' });
  }

  // Only Initial and Failure are left. For a payment that is already Failure, the processor also answers 200.
  const payment = findNewestEasyCreditPayment(payments);
  if (!payment) {
    return respond({ status: 'none' });
  }

  const response = await fetch(`${config.processorUrl}/webhook/${payment.id}/cancel`);
  if (response.ok) {
    return respond({ status: 'cancelled' });
  }

  const { errors } = (await response.json().catch(() => ({}))) as { errors?: { code?: string }[] };
  if (errors?.some(({ code }) => code === 'TransactionIsAuthorized' || code === 'PaymentInProgress')) {
    return respond({ status: 'inReview' });
  }

  return respond({ status: 'failed', httpStatus: response.status });
}
```

<br />

## Return from easyCredit

easyCredit sends the shopper back to one of the three `redirectLinks`:

- **`urlSuccess`:** the shopper completed the easyCredit form. The payment is not authorized yet. Show the review step with the summary, see [Labels and summary](#labels-and-summary). Then [authorize and create the order](#authorize-and-create-the-order).
- **`urlCancellation` and `urlDenial`:** the connector sends these through the cancel webhook. The cancel webhook sets the payment to `Failure` and [releases the cart](./CancelPayment.md#cart-cleanup). Then the webhook redirects the shopper to your URL. If the cancel fails, or easyCredit already authorized the payment, the redirect target is different, see [Request from the browser](./CancelPayment.md#request-from-the-browser).

For an express checkout, `urlSuccess` opens the confirm page, and the cancel and denial links open the cart. See [Express checkout](#express-checkout).

The connector does not add a status to your URLs. To show a message, add your own marker to the URLs, for example `?status=cancelled` and `?status=denied`. Your shop routes the `step` parameter to the correct checkout step.

> **Recommended pattern**
>
> Also handle `error=cancel_failed`. In that case, the payment can still be `Initial`. Let the shopper try again, or call the cancel webhook from the BFF.

```ts
// Browser. File easycredit-return.ts. Call this when the payment step of the checkout opens.
export function showEasyCreditReturnMessage(): void {
  const params = new URLSearchParams(window.location.search);

  if (params.get('error') === 'cancel_failed') {
    // "The payment was not cancelled. Please try again or select a different payment method."
    showError('Die Zahlung wurde nicht abgebrochen. Bitte versuchen Sie es erneut oder wählen Sie eine andere Zahlungsart.');
  } else if (params.get('status') === 'cancelled') {
    // "You cancelled the payment. Please select a payment method."
    showInfo('Sie haben die Zahlung abgebrochen. Bitte wählen Sie eine Zahlungsart.');
  } else if (params.get('status') === 'denied') {
    // "easyCredit did not accept the payment. Please select a different payment method."
    showInfo('easyCredit hat die Zahlung nicht angenommen. Bitte wählen Sie eine andere Zahlungsart.');
  }
}
```

<br />

## Labels and summary

**Label.** `createLabelBuilder().build({ paymentType })` renders the easyCredit label of a payment type, see [Label component](./WebComponents.md#label-component). The label renders only if `WIDGET_ENABLED` is `1`. For pay by invoice, easyCredit controls the label text, see *A/B test* in [Terms](#terms).

**Summary.** `createSummaryBuilder().build({ paymentId, paymentType })` renders the payment details on the review step. The summary reads `GET /payments/:paymentId` and needs a valid session. Pass the payment type that the shopper selected. The summary then shows the correct type even if the response is an error. See [Web Components](./WebComponents.md#summary-component).

**Interest.** The cart total and the order total do not include the installment interest. The summary component gives the easyCredit `decision` to the easyCredit web component. This guide does not describe what the easyCredit component shows. Show the interest and the total with interest in the order summary of your shop, see [Show the interest](#show-the-interest).

After the return to `urlSuccess`, the browser has no payment ID. Get the payment ID from the BFF:

```ts
// BFF. File getEasyCreditPayment.ts. Action "cart/getEasyCreditPayment": the current attempt, for the summary on the review step.
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  findNewestEasyCreditPayment,
  getBffToken,
  getCartId,
  getCartPayments,
  getEasyCreditBffConfig,
  isInvoice,
  isLiveExpressPayment,
  noCartResponse,
} from './easycredit-bff';

export async function getEasyCreditPayment(request: Request, actionContext: ActionContext): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const config = getEasyCreditBffConfig(actionContext);
  const payment = findNewestEasyCreditPayment(await getCartPayments(config, await getBffToken(config), cartId));

  // isExpress makes the checkout call Express Return. Only its answer done locks the confirm page, see "Confirm page".
  const body = payment
    ? {
        paymentId: payment.id,
        paymentType: isInvoice(payment) ? 'BILL_PAYMENT' : 'INSTALLMENT_PAYMENT',
        isExpress: isLiveExpressPayment(payment),
      }
    : {};

  return { statusCode: 200, body: JSON.stringify(body), sessionData: request.sessionData };
}
```

```ts
// Browser. File easycredit-summary.ts: review step after the return from easyCredit.
import type { PaymentType } from '@shopmacher/easy-credit-commercetools-component';
import { createEnabler } from './easycredit-enabler';
import { callAction } from './easycredit-call-action';

export async function mountEasyCreditSummary(): Promise<void> {
  const { paymentId, paymentType } = await callAction<{ paymentId?: string; paymentType?: PaymentType }>(
    'cart/getEasyCreditPayment',
  );
  if (!paymentId) {
    return;
  }

  const { sessionId } = await callAction<{ sessionId: string }>('cart/getEasyCreditSession');
  const summaryBuilder = await (await createEnabler(sessionId)).createSummaryBuilder();

  summaryBuilder.build({ paymentId, paymentType }).mount('#easycredit-summary');
}
```

<br />

## Show the interest

For an installment payment, the shopper pays the goods value and the interest. The cart total and the order total contain only the goods value, and the connector authorizes only this amount. We recommend that the review step shows the interest as a separate line and a total that includes the interest. This applies to the regular and the express checkout. Show both values in every place of the review step that shows the total. An example is a mobile order summary.

The interest is for display only. Do not add the interest to the cart, for example as a custom line item. If you do, the cart total differs from the easyCredit order value, and [Authorize Payment](./AuthorizePayment.md) fails with `400 AmountMismatch`.

The `decision` of [Get Payment](./GetPayment.md) (`GET /payments/:paymentId`) has the values. Show the interest line only if the checks in [Showing the interest on the storefront](./GetPayment.md#showing-the-interest-on-the-storefront) pass, as `toEasyCreditInterest` below does. Otherwise, show the cart total without an interest line.

**When to read.** When the review step opens and each time the cart total changes, read the interest. Do not keep an older result. For an express cart, read the interest only after `completeExpressReturn` answered `done`, see [Express return](#express-return). Before that, the amount is not final.

> **Recommended pattern**
>
> The BFF action applies the checks and returns cent amounts. The browser only renders these amounts. The action calls Get Payment with a timeout of 6 seconds.

```ts
// BFF. File getEasyCreditInterest.ts. Action "cart/getEasyCreditInterest": the interest and the total for the review step.
import type { CentPrecisionMoney } from '@commercetools/platform-sdk';
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  findNewestEasyCreditPayment,
  getBffToken,
  getCart,
  getCartId,
  getEasyCreditBffConfig,
  getPayments,
  noCartResponse,
} from './easycredit-bff';
import { getCheckoutSession } from './getEasyCreditSession';

// Frontend stops external calls after 8 s.
const GET_PAYMENT_TIMEOUT_MS = 6000;

// Both fields are absent if the shop shows no interest line.
export type EasyCreditInterest = { interest?: CentPrecisionMoney; total?: CentPrecisionMoney };

type GetPaymentBody = {
  status?: string;
  paymentType?: string;
  decision?: { decisionOutcome?: string; orderValue?: number; interest?: number; totalValue?: number };
};

export function toEasyCreditInterest(body: GetPaymentBody, cartTotal: CentPrecisionMoney): EasyCreditInterest {
  const { status, paymentType, decision } = body;
  if (
    (status !== 'PREAUTHORIZED' && status !== 'AUTHORIZED') ||
    paymentType !== 'INSTALLMENT_PAYMENT' ||
    decision?.decisionOutcome !== 'POSITIVE' ||
    typeof decision.orderValue !== 'number' ||
    typeof decision.interest !== 'number' ||
    typeof decision.totalValue !== 'number'
  ) {
    return {};
  }

  const toMoney = (eur: number): CentPrecisionMoney => ({
    ...cartTotal,
    centAmount: Math.round(eur * 10 ** cartTotal.fractionDigits),
  });
  // A decision for a different amount is stale.
  if (toMoney(decision.orderValue).centAmount !== cartTotal.centAmount) {
    return {};
  }

  return { interest: toMoney(decision.interest), total: toMoney(decision.totalValue) };
}

export async function getEasyCreditInterest(request: Request, actionContext: ActionContext): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const config = getEasyCreditBffConfig(actionContext);
  const cart = await getCart(config, await getBffToken(config), cartId);
  const payment = findNewestEasyCreditPayment(getPayments(cart));
  if (!payment) {
    return { statusCode: 200, body: JSON.stringify({}), sessionData: request.sessionData };
  }

  const session = await getCheckoutSession(request, config, cartId);
  const response = await fetch(`${config.processorUrl}/payments/${payment.id}`, {
    headers: { 'X-Session-Id': session.sessionId },
    signal: AbortSignal.timeout(GET_PAYMENT_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Get Payment failed with status ${response.status}`);
  }

  const result = toEasyCreditInterest((await response.json()) as GetPaymentBody, cart.totalPrice);

  return {
    statusCode: 200,
    body: JSON.stringify(result),
    sessionData: { ...request.sessionData, easyCreditSession: session },
  };
}
```

```ts
// Browser. File easycredit-interest.ts. Review step: call this when the step opens and each time the cart total changes.
// Copy the type EasyCreditInterest into your storefront if it cannot import it from the extension.
import type { EasyCreditInterest } from './getEasyCreditInterest';
import { callAction } from './easycredit-call-action';

export async function loadEasyCreditInterest(): Promise<EasyCreditInterest> {
  try {
    return await callAction<EasyCreditInterest>('cart/getEasyCreditInterest');
  } catch {
    // Without the values, the order summary shows the cart total without an interest line.
    return {};
  }
}
```

Render `interest` as a separate line, for example *Zinsen für Ratenzahlung*. Render `total` in place of the cart total. Without `interest`, show the cart total as before. If the cart total changes while a call runs, use only the result of the latest call.

The demo store reads Get Payment through its action `cart/getECPayment` and applies the same checks in the browser (`getEasyCreditInterest` in `helpers/easyCredit.ts`). If the call fails, the demo store shows the cart total without the interest line, and the shopper can still place the order.

<br />

## Authorize and create the order

The shop authorizes the payment when the shopper places the order. Create the order only after the authorization succeeds.

<a id="lock-the-address"></a>**Lock the address.** After Create Payment, do not let the shopper change the billing or shipping address until the order exists. This rule also applies to a review step after the easyCredit page. If the shopper must change the address, start a new payment. For an express payment, the rule starts at Express Return. For a regular payment, an address change before authorize gives `400 AddressChangedAfterApproval`. The connector cannot see a change after the authorization request, because commercetools accepts address updates on the frozen cart. The order then has an address that easyCredit did not approve. Create the order immediately after the `204`.

For an express checkout, call Express Return first, see [Express return in this guide](#express-return). Without this call, authorize answers `400 ExpressAddressMissing`, see [Authorize Payment](./AuthorizePayment.md#express-payments).

**Which payment to authorize.** Authorize the newest easyCredit payment of the cart: the one with the latest `createdAt`. A cart can also contain older [attempts](#terms) with a `Failure` transaction. Use `findNewestEasyCreditPayment` before the order exists (authorize, summary, cancel). Use `findUsedEasyCreditPayment` from [Find the used payment](#find-the-used-payment) after the authorization (capture, refund, order display).

**Time budget.** With `{ "waitForAuthorization": true }`, the connector waits up to 30 seconds for easyCredit. commercetools Frontend stops external calls of an extension after 8 seconds. Thus the BFF stops its call after 6 seconds. The browser then calls the action again, at most 6 times in total. 6 calls of 6 seconds each take at most about 36 seconds.

> **Recommended pattern**
>
> The BFF action sends `{ "waitForAuthorization": true }` with a timeout of 6 seconds. The browser calls the BFF action again while the result is "pending". After a `204`, the browser creates the order with the existing order action of the shop.

```ts
// BFF. File authorizeEasyCreditPayment.ts. Action "cart/authorizeEasyCreditPayment".
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  findNewestEasyCreditPayment,
  getAuthorizationState,
  getBffToken,
  getCartId,
  getCartPayments,
  getEasyCreditBffConfig,
  noCartResponse,
} from './easycredit-bff';

// Frontend stops external calls after 8 s. This value leaves time for the token and the cart reads.
// If the action still passes 8 s, the browser counts the error as pending and calls again.
const AUTHORIZE_TIMEOUT_MS = 6000;

export type AuthorizeResult =
  | { status: 'authorized'; paymentId: string }
  | { status: 'pending' }
  | { status: 'failed'; httpStatus: number; code?: string; message?: string; isExpress: boolean };

// Codes that do not change when you send the request again.
const PERMANENT_5XX_CODES = ['PaymentTypeUnknown'];
// Express payments only: easyCredit refused a changed total for now. The transaction stays Initial.
const EXPRESS_RETRY_4XX_STATUSES = [408, 409, 429];

async function authorize(
  processorUrl: string,
  token: string,
  paymentId: string,
  isExpress: boolean,
): Promise<AuthorizeResult> {
  let response: globalThis.Response;
  try {
    response = await fetch(`${processorUrl}/payments/${paymentId}/authorize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ waitForAuthorization: true }),
      signal: AbortSignal.timeout(AUTHORIZE_TIMEOUT_MS),
    });
  } catch {
    // Timeout or network error: the connector can still be at work.
    return { status: 'pending' };
  }

  if (response.status === 204) {
    return { status: 'authorized', paymentId };
  }

  const body = (await response.json().catch(() => ({}))) as { errors?: Array<{ code?: string; message?: string }> };
  const code = body.errors?.[0]?.code;
  const message = body.errors?.[0]?.message;

  if (
    (response.status >= 500 && !PERMANENT_5XX_CODES.includes(code ?? '')) ||
    // A commercetools 409 (code ConcurrentModification): a concurrent change. An easyCredit 409 has another code.
    (response.status === 409 && code === 'ConcurrentModification') ||
    (isExpress && EXPRESS_RETRY_4XX_STATUSES.includes(response.status))
  ) {
    return { status: 'pending' };
  }

  return { status: 'failed', httpStatus: response.status, code, message, isExpress };
}

export async function authorizeEasyCreditPayment(request: Request, actionContext: ActionContext): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const config = getEasyCreditBffConfig(actionContext);
  const token = await getBffToken(config);
  const payment = findNewestEasyCreditPayment(await getCartPayments(config, token, cartId));

  let result: AuthorizeResult = payment
    ? await authorize(config.processorUrl, token, payment.id, payment.custom?.fields?.easyCreditExpress === true)
    : { status: 'failed', httpStatus: 400, code: 'NoEasyCreditPayment', isExpress: false };

  // A failed call can leave an open transaction: Pending or Success, or Initial after the connector sent the
  // authorization request (for example a parallel call, or a retry after an unknown result).
  // easyCredit can then still authorize. Never offer a different payment method in this state.
  if (result.status === 'failed' && payment) {
    const current = (await getCartPayments(config, token, cartId)).find(({ id }) => id === payment.id);
    const authorization = current?.transactions.find(({ type, state }) => type === 'Authorization' && state !== 'Failure');
    const sent = authorization?.state === 'Initial' && authorization.custom?.fields?.easyCreditAuthorizationSent === true;
    const state = getAuthorizationState(current);
    if (state === 'Pending' || state === 'Success' || sent) {
      result = { status: 'pending' };
    }
  }

  return { statusCode: 200, body: JSON.stringify(result), sessionData: request.sessionData };
}
```

```ts
// Browser. File easycredit-place-order.ts. Call this when the shopper places the order.
// Copy the type AuthorizeResult into your storefront if it cannot import it from the extension.
import type { PaymentType } from '@shopmacher/easy-credit-commercetools-component';
import type { AuthorizeResult } from './authorizeEasyCreditPayment';
import { callAction } from './easycredit-call-action';

// The total number of calls, including the first call.
const MAX_RETRIES = 6;
// Codes that set the transaction to Failure because the cart changed or does not fit. Their message is for shoppers.
const RESTART_CODES = [
  'AmountMismatch',
  'AddressChangedAfterApproval',
  'AddressesUnmatched',
  'InvalidBillingAddress',
  'InvalidShippingAddress',
  'InvalidAddress',
  'InvalidAmount',
  'InvalidCurrency',
  'CorporateCustomerNotAllowed',
  'InstallmentPaymentExcludedItems',
  'BillPaymentExcludedItems',
];

// paymentType: the payment type of the easyCredit payment. After a switch on the easyCredit page, this is the
// final type: read paymentType again with the action cart/getEasyCreditPayment.
// paymentMethodInfo.method is `easycredit` for installment, not INSTALLMENT_PAYMENT.
// An error of the action, for example the 8 s limit of Frontend, counts as pending.
const callAuthorize = (): Promise<AuthorizeResult> =>
  callAction<AuthorizeResult>('cart/authorizeEasyCreditPayment').catch((): AuthorizeResult => ({ status: 'pending' }));

export async function placeEasyCreditOrder(paymentType: PaymentType): Promise<void> {
  let result = await callAuthorize();

  for (let retry = 1; result.status === 'pending' && retry < MAX_RETRIES; retry++) {
    result = await callAuthorize();
  }

  if (result.status === 'authorized') {
    await createOrderFromCart();
    return;
  }

  if (result.status === 'pending') {
    // Do not create the order. easyCredit can still authorize the payment later.
    // "easyCredit is still checking your payment. We will inform you."
    showInfo('easyCredit prüft Ihre Zahlung noch. Wir informieren Sie.');
    return;
  }

  if (result.code === 'ExpressAddressMissing') {
    // Express payment without the easyCredit address. The transaction stays Initial. The checkout load calls
    // Express Return for a live express cart, then the shopper places the order again.
    window.location.reload();
    return;
  }

  if (result.code === 'TransactionNotAuthorized') {
    // easyCredit can still authorize this attempt. Do not offer a new easyCredit payment. Check it manually.
    // "We could not confirm your payment. We will contact you."
    showError('Wir konnten Ihre Zahlung nicht bestätigen. Wir melden uns bei Ihnen.');
    return;
  }

  if (result.isExpress) {
    // Express payment: leave the locked checkout and start again from the cart.
    window.location.assign('/cart?status=failed');
    return;
  }

  if (RESTART_CODES.includes(result.code ?? '')) {
    // goToPaymentStep is your function. It opens the payment step and calls
    // showEasyCreditPaymentMethods(cartId, customer, { alert, paymentType }).
    await goToPaymentStep({ alert: result.message ?? '', paymentType });
    return;
  }

  // Other errors: their message can be technical, so show your own text.
  // "easyCredit did not approve the payment. Please select a different payment method."
  showError('easyCredit hat die Zahlung nicht genehmigt. Bitte wählen Sie eine andere Zahlungsart.');
}
```

The authorize request always needs a JSON body. Send at least `{}`. Without a body, the request gets `500 General` with `Content-Type: application/json`, and `400 InvalidJsonInput` without this header. See [Authorize Payment](./AuthorizePayment.md#request).

**Results of the sample.** The sample sends `{ "waitForAuthorization": true }`. For the state after each error code and the shop action, see [Error responses](./AuthorizePayment.md#error-responses). The sample code groups the answers like this:

- `204`: the BFF returns `authorized`. The browser creates the order.
- No answer within 6 seconds (the BFF timeout), a `5xx` except `502 PaymentTypeUnknown`, a `409 ConcurrentModification` from commercetools, or, for an express payment, `408`, `409` or `429`: the BFF returns `pending`. The browser calls the action again, at most 6 times in total.
- Any other error, but the commercetools transaction is open after the call: `Pending`, `Success`, or `Initial` with `easyCreditAuthorizationSent` `true`. The BFF returns `pending`. easyCredit can still authorize the payment, so the shopper must not select a different payment method. easyCredit can also have refused the first authorization request for good. Then the calls end as "all calls are still pending", and the order recovery job cancels the payment.
- `400 ExpressAddressMissing`: the browser loads the page again. The checkout load calls Express Return, and then the shopper places the order again.
- `400 TransactionNotAuthorized`: the browser shows an error and offers no new easyCredit payment. Send an alert for a manual check in the easyCredit merchant portal.
- Any other error of an express payment: the browser leaves the [locked checkout](#confirm-page) and sends the shopper to the cart with `status=failed`.
- A code in `RESTART_CODES` for a regular payment: the browser does the [restart after a failed authorization](#restart-after-a-failed-authorization).
- Any other error of a regular payment, for example `502 PaymentTypeUnknown` or `400 TransactionNotPreauthorized`: the browser shows its own text, because the `message` can be technical.

A new call sends a second authorization request only if the commercetools transaction is still `Initial`. For the full rules, see [Authorize Payment](./AuthorizePayment.md#workflow) and [Timeout handling](./AuthorizePayment.md#timeout-handling).

**All calls are still pending.** After about 36 seconds, stop and do these steps:

1. Do not create the order.
2. Tell the shopper that easyCredit still checks the payment.
3. Let the [order recovery job](#order-recovery-job) complete the payment. The authorize callback can set the transaction to `Success` after the shopper left.

**Do not poll Get Payment** (`GET /payments/:paymentId`) for the result. Call authorize again. If you call the connector directly, set an HTTP timeout of more than 30 seconds. A proxy with a shorter time limit stops such a call. Then use the recommended pattern.

Monitor the processor logs for the prefix `EASYCREDIT_AUTHORIZED_CT_NOT_SUCCESS`. Each hit needs a manual check in the easyCredit merchant portal. See [Authorize Payment](./AuthorizePayment.md#error-responses).

**Avoid a second authorization request.** Use the recommended pattern without changes. Run the order recovery job as the fallback. The retries of the pattern are the only authorize calls that can overlap, and the connector handles them, see [Parallel and repeated calls](./AuthorizePayment.md#parallel-and-repeated-calls). Do not start other authorize calls for the same cart while a call runs:

- Disable the button that places the order.
- Ignore repeated submits for the same cart, even from a second browser tab.

The BFF timeout stops only the BFF call, not the processor call. Thus a retry can still send a second authorization request for the same transaction, see [Workflow](./AuthorizePayment.md#workflow), step 5. If easyCredit refuses the second request with a `4xx`, the shopper sees an error. But the first request can still authorize the payment. The order recovery job then finds this payment and creates the order.

<br />

## Express checkout

With the express button, the shopper starts the easyCredit payment on the product page or in the cart. The shopper enters name and address on the easyCredit page, not in your checkout. The connector then writes the name and the address to the cart.

Express checkout needs connector version 1.2.0 or later, see [Upgrade to 1.2.0](../CHANGELOG.md#upgrade-to-120). The types are in the npm package `1.2.0` and later. To enable the button, see [Connector deployment](#connector-deployment). An enabler of 1.1.0 or earlier has no `createExpressButtonBuilder`. The asset URL serves such an enabler before the deploy of 1.2.0 and after a rollback. Thus, the snippets call this method with `?.()`.

The flow:

1. The shopper clicks the express button. This starts a new [attempt](#terms). On the product page, the button first calls `prepareCart`: the BFF puts only this product into the cart.
2. The button sends `POST /payments/express`. The shop then redirects to easyCredit. See [Create Express Payment](./CreateExpressPayment.md).
3. easyCredit sends the shopper to `urlSuccess`, the confirm page of your checkout. The BFF calls the [Express Return API](./ExpressReturn.md). The connector writes the easyCredit address and the shipping method to the cart. If the cart total changed, the connector sends the new total to easyCredit. This is the amount sync, see [Shipping costs and amount sync](./ExpressReturn.md#shipping-costs-and-amount-sync).
4. The shop [locks the checkout](#confirm-page) and shows the review step. When the shopper places the order, authorize and create the order as in [Authorize and create the order](#authorize-and-create-the-order).

### Show the express button

For `mount()`, `setAmount()`, the options and the errors of the button, see [Express button component](./WebComponents.md#express-button-component). The sample applies every result of `mount()` and `setAmount()` to the container, in both directions. This page adds only what the shop does.

```ts
// Browser. File easycredit-express-button.ts: express button on the product page (PDP) or the cart page (CART).
import type { ExpressButtonBaseOptions } from '@shopmacher/easy-credit-commercetools-component';
import { createEnabler } from './easycredit-enabler';
import { callAction } from './easycredit-call-action';

type Placement = 'PDP' | 'CART';

// The product page passes the product type and a function that returns the selected variant.
type PdpProduct = { productTypeId: string; getSku: () => string };

// The latest run for each container.
const latestRun = new Map<string, number>();
// The mounted button of each container, for setAmount.
const buttons = new Map<string, { setAmount(amount: number): Promise<boolean> }>();

function showContainer(containerId: string, shown: boolean): void {
  const container = document.getElementById(containerId);
  if (container) container.hidden = !shown;
}

// Product page: call this when the shopper selects another variant. No new mount is needed.
// amount: gross price of one unit in EUR major units, for example 599.9.
export async function updateExpressAmount(amount: number): Promise<void> {
  const button = buttons.get('easycredit-express-pdp');
  if (!button) return;
  try {
    showContainer('easycredit-express-pdp', await button.setAmount(amount));
  } catch (error) {
    console.error('Cannot update the express button', error);
  }
}

// Call this when the page loads, and on the cart page again when the cart total changes.
// On the product page, call it again only for a new product (for example after a navigation).
// amount: EUR major units, for example 599.9. product: only on the product page, where it is required.
export function mountExpressButton(placement: 'PDP', amount: number, product: PdpProduct): Promise<void>;
export function mountExpressButton(placement: 'CART', amount: number): Promise<void>;
export async function mountExpressButton(placement: Placement, amount: number, product?: PdpProduct): Promise<void> {
  const containerId = `easycredit-express-${placement.toLowerCase()}`;
  const run = (latestRun.get(containerId) ?? 0) + 1;
  latestRun.set(containerId, run);
  // Never call setAmount on the button of the previous product.
  buttons.delete(containerId);

  let rendered = false;
  try {
    // The product page needs no session to show the button. prepareCart returns the session for the click.
    const sessionId =
      placement === 'CART' ? (await callAction<{ sessionId: string }>('cart/getEasyCreditSession')).sessionId : '';
    const builder = await (await createEnabler(sessionId)).createExpressButtonBuilder?.();

    if (builder && run === latestRun.get(containerId)) {
      const origin = window.location.origin;
      const common: ExpressButtonBaseOptions = {
        amount,
        // Optional: fill the width of the container, for example to match the add-to-cart button.
        fullWidth: true,
        // The shop routes these URLs itself. The names are examples. Express links must be absolute.
        redirectLinks: {
          urlSuccess: `${origin}/checkout?step=review&express=1`,
          urlCancellation: `${origin}/cart?status=cancelled`,
          urlDenial: `${origin}/cart?status=denied`,
        },
        // Processor messages are not for shoppers: show shop text for the codes you know, in the language of the shop.
        // Only UnexpectedResponse and ExpressInitFailed carry a message that is safe to show (the fixed German fallback).
        onError: (error) => {
          const known: Record<string, string> = {
            // Your own texts
            // "Pay by invoice is not possible for this item."
            BillPaymentExcludedItems: 'Der Rechnungskauf ist für diesen Artikel nicht möglich.',
            // "Installment payment is not possible for this item."
            InstallmentPaymentExcludedItems: 'Die Ratenzahlung ist für diesen Artikel nicht möglich.',
            // "easyCredit is not available for this amount."
            InvalidAmount: 'Für diesen Betrag ist easyCredit nicht verfügbar.',
            // "This payment method is not available for your cart."
            PaymentTypeNotAvailable: 'Diese Zahlungsart ist für Ihren Warenkorb nicht verfügbar.',
          };
          // A response can have more than one error: use the first one that the shop knows.
          const { code, message } =
            error.errors.find((entry) => entry.code in known) ?? error.errors[0] ?? { code: '', message: '' };
          const safe = code === 'UnexpectedResponse' || code === 'ExpressInitFailed';
          // Same text as the fixed message of the express button component.
          showError(known[code] ?? (safe ? message : 'Die Zahlung mit easyCredit konnte nicht gestartet werden. Bitte versuchen Sie es erneut oder wählen Sie eine andere Zahlungsart.'));
        },
        onSuccess: (response) => window.location.replace(response.redirectUrl),
      };
      // The product page requires prepareCart: the express payment charges the whole cart of the checkout session.
      const options =
        placement === 'PDP'
          ? {
              ...common,
              placement,
              productTypeId: product?.productTypeId, // The processor drops the payment types that exclude it
              // Runs at click time, so it reads the variant that is selected now.
              prepareCart: async () =>
                (await callAction<{ sessionId: string }>('cart/prepareExpressCart', { sku: product?.getSku() }))
                  .sessionId,
            }
          : { ...common, placement };
      const button = builder.build(options);
      buttons.set(containerId, button);
      rendered = await button.mount(`#${containerId}`);
    }
  } catch (error) {
    console.error('Cannot mount the express button', error);
  }

  // Only the latest run shows or hides the container. An overtaken mount resolves with the latest result.
  if (run === latestRun.get(containerId)) {
    showContainer(containerId, rendered);
  }
}
```

**Layout.** We recommend this layout. The easyCredit demo store also uses it:

- On the product page, put the container below the add-to-cart button. In the cart, put the container below the widget.
- Keep 20 px of space above the container.
- Pass `fullWidth: true`, so the button has the width of the add-to-cart button. Without this option, the button is 350 px wide and centered.
- Show a placeholder, for example a skeleton with the height of the button, until `mountExpressButton` resolves. With one payment type, the button and its link "Mehr Informationen" are 76 px high. In the cart, also show the placeholder while the checkout session loads.

**Product page.** Pass these values: the gross price of one unit of the selected variant, the `productTypeId` of the product (`product.productType.id`) and a function that returns the selected SKU.

- **Amount.** Use the same price as the widget: `variant.discountedPrice ?? variant.price`. `mountWidget` takes this Money value and converts it. The express button option `amount` and `setAmount()` take a number in EUR major units. Thus, convert the price before you call `mountExpressButton` or `updateExpressAmount`: `centAmount / 10 ** fractionDigits`. The quantity is always 1, so ignore the quantity field of the page. After `prepareCart`, the connector charges the cart total. Thus cart discounts can make the charged amount differ from this amount.
- **Net prices.** If the tax rate of the product for Germany (`DE`) has `includedInPrice: false`, the price is a net price. In that case, multiply the price by 1 plus the `amount` field of the tax rate, for example by `1.19` for `amount` `0.19`. Use Germany, because the product page has no shipping country.
- **Product type.** Always pass the UUID `product.productType.id`, not the product type key, see [Options](./WebComponents.md#options). The product of commercetools Frontend does not contain the product type by default, see [Product type on the product page](#product-type-on-the-product-page).
- **Prepare the cart.** `prepareCart` is required on the product page, see [Prepare the cart on the product page](#prepare-the-cart-on-the-product-page).
- **Variant change.** Call `setAmount()` with the new price, as `updateExpressAmount` does above. Mount again, with a new `build()`, only for a new product, for example after a navigation in a single-page app.
- **Click time.** `prepareCart` reads the selected variant when the shopper clicks, as `getSku` does. Do not close over the SKU at build time.
- **After `onError`.** Reload the cart in the page, because `prepareCart` can already have replaced the cart.

**Cart page.** When the cart has loaded and when the cart total changes, mount the button. The button in the cart needs the checkout session of the cart, see [Check the payment types](./CreateExpressPayment.md#check-the-payment-types).

**Time limit.** After the shopper accepts in the easyCredit modal, `prepareCart`, `POST /payments/express` and the redirect in `onSuccess` must finish within 10 seconds. See [Mount and click behavior](./WebComponents.md#mount-and-click-behavior). Limit `prepareCart` to one cart read, one cart update and the session token. After the update, do not read the cart again or load its shipping methods. `prepareCart` needs only the cart ID and the session.

**Redirect links:**

| Link | Target | What the page does |
| --- | --- | --- |
| `urlSuccess` | the confirm page, with the marker `express=1` | Calls Express Return, then shows the review step, see [Express return](#express-return). |
| `urlCancellation` | the cart, with `status=cancelled` | Shows a message, see [Messages in the cart](#messages-in-the-cart). |
| `urlDenial` | the cart, with `status=denied` | Shows a message. |

As for a regular payment, the cancel webhook sets the payment to `Failure` and [releases the cart](./CancelPayment.md#cart-cleanup) before it redirects.

### Product type on the product page

The button needs the ID of the commercetools product type, not its key. The product projection has the ID in `productType.id`. The `Product` type of commercetools Frontend does not contain the ID. Add the ID in three places:

1. The shared `Product` type: add `productTypeId?: string`.
2. The backend `ProductMapper`, where it maps the product projection to `Product`:

   ```ts
   // BFF. File ProductMapper.ts, in the mapping from the product projection to Product.
   productTypeId: commercetoolsProduct?.productType?.id,
   ```

3. Every frontend mapper that copies `Product` into a view model, for example `toUIProduct`. Otherwise the field is lost before it reaches the product page.

Then pass `product.productTypeId` to `mountExpressButton`, see [Show the express button](#show-the-express-button). The quick view of a product uses the same mappers. Thus the quick view also gets the field.

### Prepare the cart on the product page

`prepareCart` must leave only this product in the cart, with quantity 1, and return the checkout session ID of this cart. For the reason and the other rules of the function, see [Product page](./WebComponents.md#product-page). This section adds the rules for the BFF action.

Empty the cart with cart update actions. Do not remove the cart ID from the Frontend session data (for example with a `resetCart` action). If the Frontend session data has no cart ID, many extensions load the active cart of the account for a logged-in shopper. The old cart then returns with all its items.

The cart can still be frozen, for example by the shop or after an authorization that could not finish. A frozen cart refuses line item changes. Thus, unfreeze the cart in the same update. commercetools applies the update actions in their order. The removed items do not come back after a cancel or a denial.

Before you change the cart, check its easyCredit payments. If one of them, regular or express, has an `Authorization` transaction in `Pending` or `Success`, refuse with `400` and change nothing. Such an attempt can already be an order, or it can still become an order. Do not unfreeze this cart. The button then calls `onError`. `Initial` and `Failure` attempts do not block: [Create Express Payment](./CreateExpressPayment.md#second-express-click) discards them.

> **Recommended pattern**
>
> Read the cart with its payments. Refuse a cart with an easyCredit attempt in progress. Then send one cart update with these actions:
>
> - `unfreezeCart`, only for a frozen cart
> - a `removeLineItem` for each line item
> - a `removeCustomLineItem` for each custom line item
> - one `addLineItem`
>
> Then return the checkout session of this cart. Custom line items count in the cart total. Thus, a cart that keeps one charges more than the product. If commercetools refuses the update of a frozen cart, send `unfreezeCart` in its own update first. This case is not tested, see [Test notes](#test-notes).

```ts
// BFF. File prepareExpressCart.ts. Action "cart/prepareExpressCart": the cart holds only this product. Returns { sessionId }.
import type { Cart, CartUpdateAction } from '@commercetools/platform-sdk';
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import { getEasyCreditBffConfig, isEasyCreditPayment } from './easycredit-bff';
import { getCheckoutSession } from './getEasyCreditSession';

// A regular or express attempt that is Pending or Success can become an order. Its cart must not change.
export function hasEasyCreditAttemptInProgress(cart: Cart): boolean {
  return (cart.paymentInfo?.payments ?? []).some(
    ({ obj }) =>
      !!obj &&
      isEasyCreditPayment(obj) &&
      obj.transactions.some(
        ({ type, state }) => type === 'Authorization' && (state === 'Pending' || state === 'Success'),
      ),
  );
}

// commercetools applies the actions in this order: unfreeze, empty the cart, add the product.
export function buildExpressCartActions(cart: Cart, sku: string): CartUpdateAction[] {
  return [
    ...(cart.cartState === 'Frozen' ? [{ action: 'unfreezeCart' } as CartUpdateAction] : []),
    ...cart.lineItems.map((lineItem): CartUpdateAction => ({ action: 'removeLineItem', lineItemId: lineItem.id })),
    ...cart.customLineItems.map(
      (customLineItem): CartUpdateAction => ({ action: 'removeCustomLineItem', customLineItemId: customLineItem.id }),
    ),
    { action: 'addLineItem', sku, quantity: 1 },
  ];
}

export async function prepareExpressCart(request: Request, actionContext: ActionContext): Promise<Response> {
  const { sku } = JSON.parse(request.body ?? '{}') as { sku?: string };
  if (!sku) {
    return { statusCode: 400, body: JSON.stringify({ message: 'No sku' }), sessionData: request.sessionData };
  }

  // The cart of the shopper, with paymentInfo.payments[*] expanded. For a logged-in shopper, the cart of the account.
  const cart = await getShopCart(request, actionContext);
  if (hasEasyCreditAttemptInProgress(cart)) {
    return {
      statusCode: 400,
      body: JSON.stringify({ message: 'easyCredit payment in progress' }),
      sessionData: request.sessionData,
    };
  }

  const updatedCart = await updateShopCart(actionContext, cart, buildExpressCartActions(cart, sku));
  const session = await getCheckoutSession(request, getEasyCreditBffConfig(actionContext), updatedCart.id);

  return {
    statusCode: 200,
    body: JSON.stringify({ sessionId: session.sessionId }),
    sessionData: { ...request.sessionData, cartId: updatedCart.id, easyCreditSession: session },
  };
}
```

`getShopCart` and `updateShopCart` use the cart API of your extension, see the placeholders at the start of this guide. `getShopCart` must expand `paymentInfo.payments[*]`, because the check needs the transactions. A cart update needs the scope `manage_orders`. The BFF API client of this guide does not have this scope.

### Express return

On the confirm page, call the [Express Return API](./ExpressReturn.md) before you show the summary. Express Return writes the easyCredit address and the shipping method to the cart and syncs the amount. You can repeat the call: a second call changes nothing. Express Return uses the checkout session, not a bearer token.

**Classify a failed call by the payment state, not by the error code.** The same code can mean "call again" or "the attempt ended": `TransactionNotPreauthorized` has two rows in [Error responses](./ExpressReturn.md#error-responses). Thus, after each failed call, read the payment again. Use the state of its `Authorization` transaction:

| `Authorization` state after the call | Result | Shop action |
| --- | --- | --- |
| `Failure` | `abandoned` | The connector [ended the attempt](./AuthorizePayment.md#ends-the-attempt) and unfroze the cart. Send the shopper to the cart with `status=failed`. |
| `Pending` or `Success` | `done` | The return is already complete. Show the review step. |
| `Initial`, with `PaymentTypeNotAvailable` or `PaymentTypeUnknown` | `cancel` | A repeated call usually gets the same answer. The browser ends the attempt with the [cancel action](#create-the-payment-and-redirect), then handles the result as `abandoned`. If the cancel fails, the result is `failed`. |
| `Initial`, with `TransactionNotPreauthorized` | `done` | An earlier authorize call sent the authorization request, see [Classify TransactionNotPreauthorized](./ExpressReturn.md#classify-transactionnotpreauthorized). Show the review step and authorize. |
| `Initial` with another code, or the payment cannot be read | `pending` | The attempt is still open. Call again, within the limit below. |

> **Recommended pattern**
>
> The BFF action calls Express Return with a timeout of 6 seconds. The browser calls the action at most 3 times. Some errors never change the payment state (for example `InvalidSession`). Thus, the number of calls must have a limit.

```ts
// BFF. File expressReturnEasyCreditPayment.ts. Action "cart/expressReturnEasyCreditPayment": confirm page after urlSuccess.
import type { ActionContext, Request, Response } from '@frontastic/extension-types';
import {
  findNewestEasyCreditPayment,
  getAuthorizationState,
  getBffToken,
  getCartId,
  getCartPayments,
  getEasyCreditBffConfig,
  noCartResponse,
} from './easycredit-bff';
import { getCheckoutSession } from './getEasyCreditSession';

// Frontend stops external calls after 8 s.
const EXPRESS_RETURN_TIMEOUT_MS = 6000;

// Express Return keeps the attempt for these codes. A repeated call usually gets the same answer, so this sample
// ends the attempt. This is a choice: a later call can succeed if easyCredit changes its webshop data.
const END_WITH_CANCEL_CODES = ['PaymentTypeNotAvailable', 'PaymentTypeUnknown'];

// code: the error code of the connector, only for the logs.
export type ExpressReturnResult = { status: 'done' | 'pending' | 'abandoned' | 'cancel'; code?: string };

export async function expressReturnEasyCreditPayment(
  request: Request,
  actionContext: ActionContext,
): Promise<Response> {
  const cartId = getCartId(request);
  if (!cartId) {
    return noCartResponse(request);
  }

  const config = getEasyCreditBffConfig(actionContext);
  const token = await getBffToken(config);
  // Only an express payment. A reload of the confirm page with express=1 must not post a regular payment.
  const payment = findNewestEasyCreditPayment(
    (await getCartPayments(config, token, cartId)).filter((p) => p.custom?.fields?.easyCreditExpress === true),
  );
  const session = await getCheckoutSession(request, config, cartId);
  const respond = (result: ExpressReturnResult): Response => ({
    statusCode: 200,
    body: JSON.stringify(result),
    sessionData: { ...request.sessionData, easyCreditSession: session },
  });

  if (!payment) {
    return respond({ status: 'abandoned' });
  }

  let code: string | undefined;
  try {
    const response = await fetch(`${config.processorUrl}/payments/express/${payment.id}/return`, {
      method: 'POST',
      headers: { 'X-Session-Id': session.sessionId },
      signal: AbortSignal.timeout(EXPRESS_RETURN_TIMEOUT_MS),
    });
    if (response.ok) {
      return respond({ status: 'done' });
    }

    const body = (await response.json().catch(() => ({}))) as { errors?: Array<{ code?: string }> };
    code = body.errors?.[0]?.code;
  } catch {
    // Timeout or network error: the payment state decides below.
  }

  // The error code cannot tell "call again" from "abandoned". Read the payment again.
  const current = (await getCartPayments(config, token, cartId)).find(({ id }) => id === payment.id);
  const state = getAuthorizationState(current);

  if (state === 'Failure') {
    return respond({ status: 'abandoned', code });
  }

  // These codes keep the attempt. This sample treats them as final: the browser ends the attempt with the
  // cancel action, so that the cart is no longer a live express cart. Then the shopper starts again.
  if (state === 'Initial' && code && END_WITH_CANCEL_CODES.includes(code)) {
    return respond({ status: 'cancel', code });
  }

  // Usually an earlier authorize call already sent the authorization request, and easyCredit authorized the payment.
  // The cart then has the easyCredit address. Continue with the review step and authorize. Rarely, easyCredit
  // reports OPEN or DECLINED: authorize then fails, and the shopper goes back to the cart.
  if (state === 'Initial' && code === 'TransactionNotPreauthorized') {
    return respond({ status: 'done', code });
  }

  return respond({ status: state === 'Pending' || state === 'Success' ? 'done' : 'pending', code });
}
```

```ts
// Browser. File easycredit-express-return.ts. Call this on every checkout load while the cart is a live express cart,
// and when the confirm page opens with express=1.
// Copy the type ExpressReturnResult into your storefront if it cannot import it from the extension.
import type { ExpressReturnResult } from './expressReturnEasyCreditPayment';
import type { CancelResult } from './cancelEasyCreditPayment';
import { callAction } from './easycredit-call-action';

// The total number of calls, including the first call.
const MAX_RETRIES = 3;

export async function completeExpressReturn(): Promise<'done' | 'abandoned' | 'failed'> {
  for (let retry = 0; retry < MAX_RETRIES; retry++) {
    try {
      const { status } = await callAction<ExpressReturnResult>('cart/expressReturnEasyCreditPayment');
      if (status === 'cancel') {
        // End the attempt. Only a successful cancel makes the cart a regular cart again.
        const cancel = await callAction<CancelResult>('cart/cancelEasyCreditPayment');
        return cancel.status === 'cancelled' || cancel.status === 'none' ? 'abandoned' : 'failed';
      }
      if (status !== 'pending') {
        return status;
      }
    } catch {
      // An error of the action, for example the 8 s limit of Frontend, counts as pending.
    }
  }

  return 'failed';
}
```

The action names, payloads and response shapes in these snippets are examples. You can use your own. Keep one rule of the snippet above: the express return uses only a payment with `easyCreditExpress` `true`, and answers `abandoned` without one.

What the checkout does with the result:

- **`done`:** load the cart again, because the cart now has the easyCredit address and the shipping method. Remove `express=1` from the URL. Then lock the checkout and show the review step, see [Confirm page](#confirm-page).
- **`abandoned`:** with `express=1`, send the shopper to the cart with `status=failed`. Without this marker, load the cart again and run the regular checkout. The connector already ended the attempt.
- **`failed`:** with `express=1`, the attempt is still open. Show an error with a button that calls `completeExpressReturn` again, and a link to the cart. Do not enable the button that places the order. Without `express=1`, run the regular checkout without the lock. If the attempt is over or still `OPEN` at easyCredit, [Create Payment](./CreatePayment.md) in the regular checkout ends the attempt. In other cases, for example `PREAUTHORIZED`, `AUTHORIZED` or a failed easyCredit lookup, Create Payment answers `400 PaymentInProgress`. See [Abandoned attempt](./CreateExpressPayment.md#abandoned-attempt).

While `completeExpressReturn` runs, show a placeholder in the checkout. While the return runs, do not show the checkout steps or the easyCredit summary. The address, the shipping method and the amount are not final yet. The demo store hides the steps (and with them the easyCredit summary in the payment preview) while the return runs, and keeps the order summary with the cart totals visible. The button of the demo store that places the order stays disabled while the return runs or while the error for `failed` shows.

### Confirm page

A cart is a live express cart if its current easyCredit payment has two properties: the custom field `easyCreditExpress` `true`, and an `Authorization` transaction that is not `Failure`. `isLiveExpressPayment` in the [shared BFF helpers](#shared-bff-helpers) checks this on the commercetools payment. The browser can get the result in two ways:

- as `isExpress` from `cart/getEasyCreditPayment`, as in this guide, see [Labels and summary](#labels-and-summary).
- from the payments of the cart in the browser. The demo store does this: its cart mapping keeps the raw commercetools payment in `payment.debug`, and the storefront checks the same rule there.

**Sequence.** Each time the checkout loads, do these steps:

1. Check `isExpress` from `cart/getEasyCreditPayment`. If it is `false` and the URL has no `express=1`, run the regular checkout. See [Labels and summary](#labels-and-summary).
2. Call `completeExpressReturn`, see [Express return in this guide](#express-return).
3. Handle the result `done`, `abandoned` or `failed`, see [Express return in this guide](#express-return).
4. If the result is `done`, lock the checkout, as this section describes below. Your shop keeps the lock state. The connector has no lock function, and the shop calls no endpoint for the lock.
5. Mount the summary, see [Labels and summary](#labels-and-summary).
6. Load the interest, see [Show the interest](#show-the-interest).
7. When the shopper places the order, authorize, see [Authorize and create the order](#authorize-and-create-the-order).

While the cart is a live express cart, call Express Return each time the checkout loads, not only with `express=1`. You can repeat the call: a returned attempt answers `done` again. Lock the checkout only after the call answered `done` on this page load. A shipping address on the cart does not prove the return: the shopper can enter one in the regular address step.

If the shopper leaves the easyCredit page without finishing, the return answers according to the easyCredit status, see [Express Return API](./ExpressReturn.md#workflow). An `OPEN`, `DECLINED` or `EXPIRED` attempt answers `abandoned`. If the shopper closes the tab on the easyCredit decision page, the attempt is `PREAUTHORIZED`. The return then answers `done`, and the checkout locks with the easyCredit address. Handle each result as in [Express return in this guide](#express-return): only `done` locks the checkout. If the checkout locks without a returned attempt, the shopper cannot buy.

While the checkout is locked:

- Open the review step, even if the URL asks for a different step.
- Do not let the shopper edit the address, the shipping method or the payment method.
- Hide the form for discount codes.

The reasons: easyCredit cannot change the address of a transaction, see [Changes after the return](./ExpressReturn.md#changes-after-the-return). easyCredit accepts no higher amount, see [Shipping costs and amount sync](./ExpressReturn.md#shipping-costs-and-amount-sync). A different shipping method or a removed discount code can increase the total. The shopper selected the payment type on the easyCredit page.

A cancelled or declined express attempt stays on the cart as `Failure`. This attempt is not live. Thus, it does not lock the regular checkout. The shopper can then use the regular checkout or the express button again.

At authorization, `findNewestEasyCreditPayment` finds the express payment. The authorization checks the address again and syncs a total that changed after the return, see [Authorize Payment](./AuthorizePayment.md#express-payments).

### Messages in the cart

The cart page reads `status` from the URL and shows a message:

| `status` | Source | Message (example) | English meaning |
| --- | --- | --- | --- |
| `cancelled` | `urlCancellation` | Sie haben die Zahlung abgebrochen. Bitte wählen Sie eine Zahlungsart. | You cancelled the payment. Please select a payment method. |
| `denied` | `urlDenial` | easyCredit hat die Zahlung nicht angenommen. Bitte wählen Sie eine andere Zahlungsart. | easyCredit did not accept the payment. Please select a different payment method. |
| `failed` | Express Return result `abandoned`, or an authorize error of an express payment | Die easyCredit-Zahlung konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut. | The easyCredit payment could not be completed. Please try again. |


<br />

## Order recovery job

The order recovery job completes or cancels easyCredit payments that the checkout did not complete. Your shop needs this job, because a payment can become authorized after the shopper left the checkout.

Run the job on a schedule in your back end, for example every 5 minutes. While the previous run is still active, the job must not start a run. Each authorize call for a `Pending` payment can take 30 seconds.

The connector does not include this job. Run the job where your other back-office jobs run, for example as a Connect job application or a cron job. Do not run the job in the Frontend extension, because an action runs only for a request. Use the back-office API client, with the scopes `manage_orders` (carts and orders) and `view_payments`.

**Lower time limit.** The go-live time is the time when a connector version first runs in production. For an upgrade, this is the time when [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment) shows the status `Deployed` after the redeploy. The job must process only payments that were created after the go-live time in this list:

- New shop: the time of the first deployment.
- Upgrade from 1.1.0 to 1.2.0: keep the go-live time of 1.1.0.
- Upgrade from 1.0.x directly to 1.2.0: the go-live time of 1.2.0.

For an upgrade from 1.1.0, the CHANGELOG also records the go-live time of 1.2.0. Use that time only to release the carts that stay frozen, see [Details for 1.2.0](../CHANGELOG.md#details-for-120). The job uses the go-live time of the list above.

Older payments can have a 1.0.x state. The job must not cancel them or send alerts for them. Examine these payments one time manually, see step 5 of the [upgrade checklist](../CHANGELOG.md#upgrade-checklist).

Start the job immediately after the go-live time. In the first run, do not use now minus 24 hours as the lower limit of the `Success` query. Use the go-live time. Thus, the job also finds payments that became `Success` before its first run.

**Find the payments.** Query the payments with `GET /{projectKey}/payments?where=...` and these [query predicates](https://docs.commercetools.com/api/predicates/query). A predicate on an array, such as `transactions(...)`, matches if one element meets all conditions in the parentheses. Write the times as ISO 8601 UTC values, for example `"2026-11-16T10:00:00.000Z"`:

```text
paymentMethodInfo(paymentInterface="easycredit") and transactions(type="Authorization" and state="Success") and lastModifiedAt < "<now minus 10 minutes>" and lastModifiedAt > "<now minus 24 hours>" and createdAt > "<go-live time>"
paymentMethodInfo(paymentInterface="easycredit") and transactions(type="Authorization" and state="Pending") and lastModifiedAt < "<now minus 10 minutes>" and createdAt > "<go-live time>"
paymentMethodInfo(paymentInterface="easycredit") and transactions(type="Authorization" and state="Initial") and lastModifiedAt < "<now minus 24 hours>" and createdAt > "<go-live time>"
```

We recommend that you test the predicates against your project before you run the job. For our checks of the predicates, see [Test notes](#test-notes).

`lastModifiedAt` changes with each update of the payment. Thus, the job does not select a payment that the checkout updated a short time ago. The lower limit of 24 hours keeps the `Success` query small. The connector writes `paymentInterface` `easycredit` in lowercase.

For each payment, read its cart with the predicate `paymentInfo(payments(id="<paymentId>"))`. The connector uses the same predicate. If the cart is `Ordered`, skip the payment. If no cart exists, send an alert for a manual check.

**Do one action for each payment.** The times are example values:

| `Authorization` state | Action |
| --- | --- |
| `Success` | Create the order from the cart, see **Create the order** below. Check the `lastModifiedAt` of the payment. If it is more than 23 hours ago and no order exists, send an alert for a manual check. The payment then leaves the query window. |
| `Pending`, not modified for 10 minutes | Call authorize with `{ "waitForAuthorization": true }` and an HTTP timeout of more than 30 seconds. See the authorize answers below. Never cancel a `Pending` payment automatically. |
| `Initial`, not modified for 24 hours | The shopper did not complete the checkout. Call the cancel webhook without query parameters. See the cancel answers below. Do not call authorize: for an easyCredit status `PREAUTHORIZED`, authorize sends the authorization request, but the shopper has not placed the order. |

**Authorize answers:**

| Answer | Job action |
| --- | --- |
| `204` | Create the order. |
| `401` or `403` | The token of the job is not valid or has no scope, or easyCredit refused the credentials of the connector. Stop the whole run and send an alert. Do not change a payment. |
| `504`, `408`, `429`, other `5xx` | Leave the payment. Try again in the next run. If the payment is still open 6 hours after its `createdAt`, send an alert. |
| `502 PaymentTypeUnknown` | Do not try again. Send an alert. |
| `400 AmountMismatch`, `400 TransactionNotAuthorized` | The transaction is `Failure`, but easyCredit can have authorized the payment. Do not create the order. Send an alert for a manual check in the easyCredit merchant portal. |
| `400 TransactionNotPreauthorized` | If easyCredit declined the payment or the payment expired, authorize already set the transaction to `Failure` and unfroze the cart. Nothing more is necessary. Otherwise the payment stays `Pending`: send an alert. |
| Any other `4xx` | Send an alert. Do not cancel the payment. |

**Cancel answers:**

| Answer | Job action |
| --- | --- |
| `200` | The payment is `Failure` and the cart is [released](./CancelPayment.md#cart-cleanup). Nothing more is necessary. |
| `400 PaymentInProgress` | The payment is `Pending` now. A parallel authorization sent the request to easyCredit. Do nothing. The next runs handle the payment as `Pending`. |
| `400 TransactionIsAuthorized` | easyCredit authorized the payment. Do not call authorize in the same run. The authorize callback normally sets the payment to `Success`, and the `Success` query then selects it. If the payment stays `Initial`, the next runs get this answer again: send an alert. |
| Any other answer | Send an alert. |

**Create the order.** Use [Create Order from Cart](https://docs.commercetools.com/api/projects/orders#create-order-from-cart): `POST /{projectKey}/orders` with the body `{ "cart": { "typeId": "cart", "id": "<cartId>" }, "version": <cartVersion> }`. The token needs `manage_orders`. The job cannot use `createOrderFromCart` of the browser. Set the same fields as the order creation of your shop, for example `orderNumber`. The linked page lists all fields of the body (`OrderFromCartDraft`).

**Tell the shopper.** The checkout did not create the order. The shopper saw that easyCredit still checks the payment, or an error, see [Authorize and create the order](#authorize-and-create-the-order). After the job creates the order, tell the shopper that the order exists, for example with your usual order confirmation. The text and the channel are your decision. The connector sends no message to the shopper.

**Alerts.** An alert is a message to the monitoring channel of your team, for example e-mail, chat or an incident tool. Send each alert only once for each payment and reason. For example, store the payment IDs and reasons of sent alerts in a store of the job.

<br />

## Find the used payment

An order can contain more than one easyCredit payment. A cancelled, declined or failed [attempt](#terms) stays on the cart and on the order with a `Failure` transaction. For example, the shopper cancels on the easyCredit page and then pays with the other easyCredit type.

To find the payment that the shopper used, select the payment that has:

- `paymentMethodInfo.paymentInterface` `easycredit` (case-insensitive)
- an `Authorization` transaction in the state `Success`

Read the payment type from `paymentMethodInfo.method`. `BILL_PAYMENT` is pay by invoice. All other values are installment. Installment payments keep `easycredit` as the `method`.

Use the commercetools payment, for example from a cart or order that you read with the expand `paymentInfo.payments[*]`. Do not use the payment objects that your Frontend extension converts for the browser. These objects can have different field names.

```ts
// BFF. Add this to the file easycredit-bff.ts. The used payment: easyCredit, with a successful authorization.
export function findUsedEasyCreditPayment(payments: Payment[]): Payment | undefined {
  return payments.find(
    (payment) =>
      isEasyCreditPayment(payment) &&
      payment.transactions.some(({ type, state }) => type === 'Authorization' && state === 'Success'),
  );
}
```

Use this payment for capture and refund. `isInvoice` in the [shared BFF helpers](#shared-bff-helpers) tells you the payment type. A server job outside the Frontend extension can copy `findUsedEasyCreditPayment`, `isEasyCreditPayment` and `isInvoice`. These functions use only the commercetools types.

<br />

## Capture

When the order ships, capture the payment. You can let the connector do this: with `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`, the connector captures the payment when the order changes to `Shipped`. See [Capture on shipment state](./CapturePayment.md#capture-on-shipment-state). Otherwise, call `POST /payments/:paymentId/capture` from your fulfilment system, your order management system or a server job. Use a token of the [back-office API client](#back-office-api-client). Do not call the capture endpoint from the storefront.

The body is `{ "trackingNumber"?: string }`, with at most 50 characters. The body is required: send at least `{}`. Without a body, the request gets `500 General` with `Content-Type: application/json`, and `400 InvalidJsonInput` without this header. See [Capture Payment](./CapturePayment.md#request).

Use the payment from [Find the used payment](#find-the-used-payment). See [Capture Payment](./CapturePayment.md).

Capture only through the connector. A capture in the easyCredit merchant portal is not supported, see [Capture Payment](./CapturePayment.md#overview).

The connector captures a payment only once, see [Repeated requests](./CapturePayment.md#repeated-requests). The capture has no amount, see [Capture Payment](./CapturePayment.md#workflow), step 5. For a split shipment, decide when your shop reports the shipment, for example with the first or with the last parcel. If you do not ship a part of the order, refund that part.

Get `trackingNumber` from the delivery data of your shop. An example is the parcel tracking number from your carrier or fulfilment system. For a split shipment, send the tracking number of the parcel that you report.

The booking notification completes the `Charge` transaction, so register the [notification URL](#notification-url).

If a capture fails, the payment custom field `easyCreditCaptureError` shows the error, see [Capture error field](./CapturePayment.md#capture-error-field).

<br />

## Refund

Refund is a back-office operation. Call `POST /payments/:paymentId/refund` from a Merchant Center custom application, your order management system or a server job. Use a token of the [back-office API client](#back-office-api-client). Do not offer refunds to shoppers in the storefront.

The body is `{ "amount": number }` in EUR major units. After a timeout, do not send the refund again before you read the `Refund` transactions of the payment. Each request creates a new refund. Thus, send the refund again only if the earlier `Refund` transaction is `Failure`. The booking notification completes the `Refund` transaction, so register the [notification URL](#notification-url). For the full rules, see [Refund Payment](./RefundPayment.md#response).

<br />

## Test and go live

**easyCredit test webshop.** The connector has no sandbox setting. The connector always calls the easyCredit APIs at `https://ratenkauf.easycredit.de/api` and `https://partner.easycredit-ratenkauf.de/api`. `WEBSHOP_ID` and `API_PASSWORD` select the easyCredit webshop.

To test, ask easyCredit for the credentials of an easyCredit test webshop. Use these credentials in a separate test deployment. Register the notification URL of each deployment for its own webshop ID in the merchant portal. easyCredit provides the test data, see the [easyCredit developer documentation](https://developer.easycredit-ratenkauf.de/).

**Webshop access.** The connector gets the activation and the limits of the payment types from easyCredit. To check the access, send this request with the `WEBSHOP_ID` and the `API_PASSWORD` of the deployment:

```sh
curl -u '<WEBSHOP_ID>:<API_PASSWORD>' 'https://ratenkauf.easycredit.de/api/payment/v3/webshop/<WEBSHOP_ID>'
```

The response must have the status `200`. It must contain `installmentPaymentActive` (boolean), `minInstallmentValue` and `maxInstallmentValue` (numbers). For pay by invoice, it must also contain `billPaymentActive`, `minBillingValue` and `maxBillingValue`. The minimum must not be more than the maximum. If `availability` is `false`, the connector offers no payment type. See [Webshop configuration](./GetPaymentMethod.md#webshop-configuration).

**Go-live checklist.** Before you go live, check that:

1. The live deployment uses the live `WEBSHOP_ID` and `API_PASSWORD`. With these values, the webshop access check above returns `200`.
2. The post-deploy script created the custom types. Read the types through the API, because the deployment status does not prove the result:
   - The transaction custom type (`TRANSACTION_CUSTOM_TYPE_KEY`, default `easy-credit-technical-transaction-id`) has the fields `easyCreditTechnicalTransactionId`, `easyCreditInterest`, `easyCreditTotalValue`, `easyCreditCartFrozen`, `easyCreditAuthorizationSent` and `easyCreditAddressHash`.
   - The payment custom type (`PAYMENT_CUSTOM_TYPE_KEY`, default `easy-credit-payment`) exists and includes `payment` in `resourceTypeIds`. The type has the fields `easyCreditExpress`, `easyCreditExpressPlaceholderAddress`, `easyCreditExpressShippingMethod` and `easyCreditCaptureError`.
   - With `CAPTURE_TRIGGER=CT_SHIPMENT_STATE`: the API Extension `easycredit-order-shipped-capture` exists, see [Setup](./CapturePayment.md#setup). In the test deployment, set one test order to `Shipped` and check its `Charge`. Then set one order with another payment method to `Shipped`, and check that the update succeeds.
3. The notification URL of the live processor is registered for the live webshop ID, see [Notification URL](#notification-url).
4. The Studio configuration of the live environment has the live processor URL and asset URL.
5. The enabler loads on your live domain without CORS or CSP errors, see [Connector deployment](#connector-deployment).
6. The processor accepts a session that your BFF creates, see [Checkout session](#checkout-session).
7. The back-office API client has a scope for capture and refund, see [Back-office API client](#back-office-api-client).
8. The order recovery job runs with its lower time limit, and its alerts reach your team.
9. In the test deployment, one order for each payment type that you offer completed: authorize, capture and refund.
10. `REDIRECT_ALLOWED_HOSTS` lists every host that serves your checkout, for example with and without `www`. Do one test checkout on each host. See [Redirect links](./CreatePayment.md#redirect-links). Without this setting, the cancel link of a regular payment can send the shopper to any site.
11. `CTP_REGION`, `CTP_API_URL`, `CTP_AUTH_URL`, `CTP_SESSION_URL`, `CTP_JWKS_URL` and `CTP_JWT_ISSUER` use the region of your project, see [Configure processor settings](../processor/README.md#configure-processor-settings).

For an upgrade, also do the upgrade steps: [From 1.0.x](../CHANGELOG.md#from-10x) or [From 1.1.0](../CHANGELOG.md#from-110). For an upgrade from 1.0.x, the webshop access check is also step 1.2 of the 1.1.0 checklist, see the [upgrade notes](../CHANGELOG.md#details).

<br />

## Troubleshooting

- **`400 PaymentTypeNotAvailable` for pay by invoice:** for the causes and what to check, see [Error responses](./GetPaymentMethod.md#error-responses).
- **`504` from Create Payment:** another payment API extension in the commercetools project can cause this. Give each other payment API extension a `condition` on its own `paymentInterface`. For the cause, see [Create Payment](./CreatePayment.md).
- **`503 EasyCreditUnavailable`:** the connector cannot read the easyCredit webshop configuration. Check that `WEBSHOP_ID` and `API_PASSWORD` are correct and that easyCredit has data for the webshop. See [Webshop configuration](./GetPaymentMethod.md#webshop-configuration).
- **The payment methods do not show:** check that the session is valid. A response without `webShopId` (for example `401 invalid_token`) hides all easyCredit options.
- **`502` or `504` when you set an order to `Shipped`:** see [Limits](./CapturePayment.md#limits).
- **`Charge` or `Refund` transactions stay `Pending`:** check that the [notification URL](#notification-url) is registered in the easyCredit merchant portal.
- **Test data for the easyCredit test webshop:** easyCredit provides the test webshop and the test data. Contact easyCredit or see the [easyCredit developer documentation](https://developer.easycredit-ratenkauf.de/).

<br />

## Test notes

These notes record our checks and the cases that we did not test. They are not rules.

- **Checkout application key.** In a project without commercetools Checkout, the Session API created two sessions: one with an unknown key and one with no key. The processor accepted the two sessions.
- **Checkout application key with commercetools Checkout.** Not tested: a project with commercetools Checkout enabled, where the Session API can check the key.
- **Update of a frozen cart.** Not tested against commercetools: one cart update with `unfreezeCart` and the line item actions of `prepareExpressCart`.
- **Predicates of the order recovery job.** A check against a commercetools project gave these results. The `Success` and `Initial` predicates found the same payments as a full filter of all payments. The API accepted the `Pending` predicate. But the project had no `Pending` payment, so the check covered only the syntax of this predicate. The cart predicate `paymentInfo(payments(id="<paymentId>"))` found the cart.
