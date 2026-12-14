# Web components

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms). For the error format, see [Error responses](./ErrorResponses.md).

This page is the reference for the five web components of the enabler: label, widget, checkout, summary and express button. It gives the options, the placement rules and the behavior of `mount()` and `onError` for each component. The components use the [easyCredit Web Components](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/getting-started-installation--docs) and add the validation logic of the connector. For the order of the integration steps and the BFF code, see the [commercetools Frontend integration guide](./CommercetoolsFrontendIntegration.md).

## Table of Contents

- [Before you start](#before-you-start)
- [Label component](#label-component)
- [Widget component](#widget-component)
- [Checkout component](#checkout-component)
- [Summary component](#summary-component)
- [Express button component](#express-button-component)
- [Mount results](#mount-results)
- [Troubleshooting](#troubleshooting)

<a id="step-1-configuration"></a>

## Before you start

- Deploy the connector and set the processor settings, see [Deploy and upgrade](../README.md#deploy-and-upgrade).
- Load the enabler at runtime from the asset URL of the connector (`<ASSET_URL>`). For the two bundles and how to load them, see [Load the enabler](./CommercetoolsFrontendIntegration.md#load-the-enabler).
- For the TypeScript types, install the npm package as a development dependency, see [Load the enabler](./CommercetoolsFrontendIntegration.md#load-the-enabler).
- The snippets on this page use the name `Enabler`. With the ES module, `Enabler` is the export of the module: `const { Enabler } = await import('<ASSET_URL>/connector-enabler.es.js')`. With the UMD bundle, use `window.Connector.Enabler`.
- The snippets replace the processor URL with the placeholder `https://<processor-url>`.
- The repository has a development page for the enabler, [assets/index.html](../assets/index.html). The Vite dev server of the `assets` folder serves this page (`npm run dev`). The page imports the source code of the enabler (`/src/main.ts`), not the deployed bundle. Use it as an example of the component calls. It is not a demo store.

<a id="step-2-initialize-and-display-the-components"></a>

## Label component

- The component uses the [easyCredit Label component](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/checkout-label--docs).
- The code is in [label.component.ts](../assets/src/components/label.component.ts).
- The component reads only `GET /operations/widget-enabled`. The label renders when `isEnabled` is `true`, that is when `WIDGET_ENABLED` is `1`. The checkout component does not read this value.
- The label component ignores `WIDGET_VISIBILITY`.
- For pay by invoice, easyCredit controls the label text. See *A/B test* in [Terms](./CommercetoolsFrontendIntegration.md#terms).
- `mount()` does not reject. For the details, see [Mount results](#mount-results).

To use this component, add this snippet to your shop:

```js
// Assumes: Enabler is loaded, see Before you start.
const enabler = new Enabler({
  processorUrl: 'https://<processor-url>',
  sessionId: '', // The label needs no session
});

async function mountLabel() {
  const labelBuilder = await enabler.createLabelBuilder();
  // paymentType: 'INSTALLMENT_PAYMENT' (default) or 'BILL_PAYMENT'
  const labelComponent = labelBuilder.build({ paymentType: 'INSTALLMENT_PAYMENT' });
  await labelComponent.mount('#easycredit-checkout-label');
}

mountLabel();
```

When the label renders, it looks like this image: ![easyCredit Label component](./assets/easycredit-label.png)

## Widget component

- The component uses the [easyCredit Widget component](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/marketing-widget--docs).
- The code is in [widget.component.ts](../assets/src/components/widget.component.ts).
- Shops mostly use the widget on the product page (PDP). To show the widget, set `WEBSHOP_ID` correctly and set `WIDGET_ENABLED` to `1`. To show the widget only on the PDP or only in the cart, set `WIDGET_VISIBILITY`, see [Placement](#placement).
- `GET /operations/widget-enabled` needs no checkout session. Thus the widget also works on product pages for shoppers who have no cart.

To use this component, add this snippet to your shop:

```js
// Assumes: Enabler is loaded, see Before you start.
// totalValue: the amount in EUR major units, for example 599.9. Your shop provides it.
const enabler = new Enabler({
  processorUrl: 'https://<processor-url>',
  sessionId: '', // The widget needs no session
});

async function mountWidget() {
  const widgetBuilder = await enabler.createWidgetBuilder();

  const widgetComponent = widgetBuilder.build({
    amount: totalValue,
  });

  // The place to display the component: a selector or the element. For the result, see the mount() rules below.
  const shown = await widgetComponent.mount('#easycredit-widget');
  document.querySelector('#easycredit-widget').hidden = !shown; // Hide without a widget
}

mountWidget();
```

The component asks the connector if the widget can show. If the widget can show, it looks like this image: ![easyCredit Widget](./assets/easycredit-widget.png)

`mount()` of the widget has these rules:

- `mount()` resolves to `true` in two cases: when the widget has rendered, or 5 seconds after the component added the easyCredit element to the page without a render. The widget still shows when the easyCredit script arrives later. `mount()` resolves to `false` when no widget shows. It does not reject.
- The component adds the element only after the connector has answered its requests. Thus `mount()` can take longer than 5 seconds in total. For installment, `mount()` also waits until the widget shows the plan. easyCredit loads the plan after the first render.
- Until the plan shows, the new widget stays hidden, without `display: none`. The reason is that easyCredit selects its layout from the width that it measures.
- If the easyCredit script that the enabler added does not load, `mount()` removes the widget and resolves `false`. If your page added the script itself, a failed load has the same result as the 5 second case.
- On the cart page, the total changes. Mount the widget again for each new total. When the new widget has rendered, the new mount replaces the widget of the earlier mount. The new mount removes only `easycredit-widget` elements, so other content of the container stays.
- If two mounts of the same container overlap, only the mount that started last changes the container. The earlier mount resolves with the result of the latest mount, so you can apply every result to the container.
- For an amount of 0 or less, `mount()` renders nothing, sends no request and resolves `false`.
- The widget can take several seconds to show, so show a placeholder until `mount()` resolves. For an example, see [Widget on the product and cart page](./CommercetoolsFrontendIntegration.md#widget-on-the-product-and-cart-page).

### Placement

`WIDGET_VISIBILITY` controls where the widget shows: `PDP_AND_CART` (default), `PDP` or `CART`. The connector reads this setting only if `WIDGET_ENABLED` is `1`. With `WIDGET_ENABLED=0`, the widget does not show anywhere. For the valid values, see [Configure processor settings](../processor/README.md#configure-processor-settings).

The widget must know if it is on a product page (PDP) or in the cart. There are two ways:

- **The shop sends `placement`.** This is optional and the safest way: `widgetBuilder.build({ amount: totalValue, placement: 'PDP' })`, or `'CART'` in the cart.
- **The widget guesses from the page path.** If the shop does not send `placement`, the widget reads the path of the current page (`location.pathname`). The widget sends the result as `placement`. The path itself never leaves the browser. The widget uses these rules:
  - The path is `/cart` or `/checkout`, optionally after one locale segment such as `/de`, `/en-GB` or `/de_DE` (a trailing `/` is allowed): cart. Examples are `/cart`, `/de/cart/` and `/en/checkout`.
  - Every other path: PDP. This includes `/p/<sku>`, `/de/p/<sku>` and `/`.
  - `cart` and `checkout` are case-sensitive and must be the whole segment. `/Cart`, `/warenkorb`, `/de/warenkorb` and `/shop/de/cart` count as PDP.

The guess fits the routes of the commercetools Frontend template. The guess has an effect only if `WIDGET_VISIBILITY` is `PDP` or `CART`. With the default `PDP_AND_CART`, the widget shows on all pages, as before.

**Wrong guess.** If your cart has another path, for example `/warenkorb` or `/shop/cart`, the widget treats your cart page as a PDP. Then:

- With `WIDGET_VISIBILITY=PDP`, the widget **shows in your cart**.
- With `WIDGET_VISIBILITY=CART`, the widget **does not show in your cart**.

In this case, send `placement` on the product page and on the cart page. There is no setting for other cart paths.

Other details:

- `placement` accepts only `PDP` and `CART`. The widget ignores other values, for example `'cart'`, and guesses from the path.
- A placement that `WIDGET_VISIBILITY` hides gets `isEnabled: false` and an empty `paymentTypes`. The connector then does not call easyCredit.
- The widget and the label call `GET /operations/widget-enabled` without custom headers. Thus the browser sends no CORS preflight for these calls. The widget sends only `?placement=PDP` or `?placement=CART`, and the label sends no query.

### Pay by invoice in the widget

- The shop does not send a payment type. `GET /operations/widget-enabled` returns `{ isEnabled, webShopId, paymentTypes, amountLimits, expressButtonEnabled, expressButtonVisibility }`. The two express fields are for the [express button](#express-button-component).
- `paymentTypes` lists what the checkout offers. The list uses the same rules as [Get Payment Method](./GetPaymentMethod.md):
  - `INSTALLMENT_PAYMENT` is in the list when installment is active for the webshop.
  - `BILL_PAYMENT` is in the list only when all of these are true: `BILL_PAYMENT_ENABLED=1`, easyCredit reports `availability` and `billPaymentActive`, and the webshop data is fresh. The check fails closed (see [Terms](./CommercetoolsFrontendIntegration.md#terms)). Stale or default data never shows pay by invoice.
- The widget renders these types as `payment-types` (for example `payment-types="INSTALLMENT,BILL"`). With both types, the easyCredit widget shows "Finanzieren ab … / Monat oder heute bestellen, in 30 Tagen zahlen". The easyCredit widget applies the easyCredit amount limits.
- The connector sends `amountLimits` only for a payment type whose [merchant amount limits](./GetPaymentMethod.md#merchant-amount-limits) narrow the easyCredit limits, for example `{ "BILL_PAYMENT": { "minAmount": 100, "maxAmount": 5000 } }`. If the `amount` of the widget is outside these limits or is not a number, the enabler does not put that type in `payment-types`.
- The enabler checks the amount only at mount. Thus mount the widget again for a new total, as the `mount()` rules above describe. If no type is left, the widget does not render.
- `GET /operations/widget-enabled?productTypeId=<uuid>` is for the [express button on the product page](#which-payment-types-the-button-shows). A value that is not a UUID gets `400`. The widget does not send this parameter. The response shape does not change.
- An empty `paymentTypes` means that the checkout offers no easyCredit payment type. The widget then does not render. This occurs in these cases:
  - Neither type is active for the webshop.
  - easyCredit reports the webshop as unavailable (the checkout answers 503 `EasyCreditUnavailable`).
  - Neither `WIDGET_ENABLED` nor `EXPRESS_BUTTON_ENABLED` is `1` (the connector then does not call easyCredit).
- If there is an error, or the lookup takes longer than 1.5 s, `paymentTypes` is empty and the widget does not render. A slow lookup continues and fills the cache (`WEBSHOP_CACHE_TTL`). The next widget then gets the full list. Thus the first widget after a deploy or a cache expiry can be missing.
- The widget sets the attribute when you mount the widget. The easyCredit component ignores later changes to `payment-types`. After the invoice setting changes, call `mount` again.

## Checkout component

- The component uses the [easyCredit Checkout component](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/checkout-checkout--docs). It renders no label. To show a label, mount a [Label component](#label-component) next to it.
- The code is in [checkout.component.ts](../assets/src/components/checkout.component.ts).
- Call `isAvailable()` before `mount()`, see [Availability](#availability).

To use this component, add this snippet to your shop:

```js
// Assumes: Enabler is loaded, see Before you start. Your shop provides these values:
// sessionId: the checkout session ID. cartId: the commercetools cart ID.
// isLoggedIn: true if the shopper is logged in.
// customerCreatedAt: the createdAt of the commercetools customer, or undefined for a guest.
// numberOfOrders: the number of earlier orders of the customer.
const enabler = new Enabler({
  processorUrl: 'https://<processor-url>',
  sessionId: sessionId, // The checkout session ID
});

async function mountCheckout() {
  const checkoutBuilder = await enabler.createCheckoutBuilder();
  // The shop routes the step parameter itself. The names are examples.
  const checkoutUrl = window.location.origin + window.location.pathname;

  const checkoutComponent = checkoutBuilder.build({
    cartId: cartId,
    paymentType: 'INSTALLMENT_PAYMENT', // optional, 'INSTALLMENT_PAYMENT' (default) or 'BILL_PAYMENT'
    // alert: 'Text above the checkout', // optional, see Alert
    redirectLinks: {
      urlSuccess: `${checkoutUrl}?step=review`,
      urlCancellation: `${checkoutUrl}?step=payment&status=cancelled`,
      urlDenial: `${checkoutUrl}?step=payment&status=denied`,
    },
    customerRelationship: {
      // One possible rule. Your shop decides which value applies.
      customerStatus: isLoggedIn && numberOfOrders > 0 ? 'EXISTING_CUSTOMER' : 'NEW_CUSTOMER',
      customerSince: customerCreatedAt?.slice(0, 10), // format yyyy-MM-dd
      numberOfOrders: numberOfOrders,
    },
    // Gets the error body of the processor, see Checkout error callback.
    onError: (error) => {
      console.error('onError', error); // Show your own message to the shopper
    },
    // Go to the easyCredit page.
    onSuccess: (response) => window.location.replace(response.redirectUrl),
  });

  if (!(await checkoutComponent.isAvailable())) {
    return false; // Hide this payment option
  }

  try {
    await checkoutComponent.mount('#easycredit-checkout'); // The place to display the component
  } catch (error) {
    console.error('failed to mount', error);
    return false;
  }
  return true;
}

mountCheckout();
```

For the format of `customerSince` and the allowed `customerStatus` values, see [Create Payment](./CreatePayment.md).

The component asks the connector if the checkout can show. If the checkout can show, it looks like this image: ![easyCredit Checkout component](./assets/easycredit-checkout.png)

### Availability

- `paymentType` selects the easyCredit payment type: `INSTALLMENT_PAYMENT` (default) or `BILL_PAYMENT`. The component asks the connector if the connector can offer this payment type for the cart. See [Get Payment Method](./GetPaymentMethod.md).
- `isAvailable()` tells you whether to show the option. The method does not reject. If the method returns `false`, hide the payment option. Some errors show the option with an alert inside the checkout component:

  | Processor response | `INSTALLMENT_PAYMENT` | `BILL_PAYMENT` |
  | --- | --- | --- |
  | `400 PaymentTypeNotAvailable` | hidden | hidden |
  | `503 EasyCreditUnavailable` | hidden | hidden |
  | `400 InvalidAmount` (cart total outside the limits) | shown with an alert | hidden |
  | `400 InstallmentPaymentExcludedItems`, `400 BillPaymentExcludedItems` | shown with an alert | shown with an alert |
  | `503 InstallmentPaymentCheckFailed`, `503 BillPaymentCheckFailed` | shown with an alert | shown with an alert |
  | `400 CorporateCustomerNotAllowed` (pay by invoice only) | not applicable | shown with an alert |
  | `400 AddressesUnmatched`, `InvalidBillingAddress`, `InvalidShippingAddress`, `InvalidAddress`, `InvalidCurrency` | shown with an alert | shown with an alert |
  | `200` without `paymentTypes.BILL_PAYMENT.available: true` | not applicable | hidden |
  | No `webShopId` in the response, for example `401 invalid_token` for a session that is missing, not valid or expired, or a `500` | hidden | hidden |
  | Network error, or a body that is not JSON | hidden | hidden |

- "Hidden" means that `isAvailable()` returns `false`. `mount()` then renders nothing, with two exceptions:

  | Case | `mount()` |
  | --- | --- |
  | Network error, or a body that is not JSON | rejects with an error, for both payment types |
  | `INSTALLMENT_PAYMENT` and no `webShopId` in the response | rejects with an error |

- If you call only `mount()`, a hidden type leaves an empty container, but your payment option still shows. For example, this occurs when installment is off (`INSTALLMENT_PAYMENT_ENABLED=0`) or easyCredit is unavailable. Thus call `isAvailable()` before you show either payment option.
- You do not have to disable an option that shows an alert. If the shopper submits that form, the processor refuses the payment with the same error, and the component calls `onError`.
- Each `isAvailable()` and `mount()` call asks the processor for the current cart state.
- If the cart total, an address or the cart ID changes, call `isAvailable()` again. If the method returns `false`, hide the payment option. Then clear the label and checkout containers that you mounted before.
- Also clear the containers before you mount an available option again. Then the container holds no outdated content.
- In TypeScript, `isAvailable` is an optional member of `CheckoutComponent`, so that custom implementations of earlier versions still compile. The components that the supplied builder returns always have this method. The builder is typed with `CheckoutComponent`, so call `isAvailable?.()` and treat a missing method as unavailable. A custom implementation that adds the method must follow the availability rules above.

A test double for availability can return the result that the test scenario needs:

```ts
const availableCheckout: CheckoutComponent = {
  mount: () => {},
  submit: () => {},
  isAvailable: async () => true,
};
const unavailableCheckout: CheckoutComponent = {
  ...availableCheckout,
  isAvailable: async () => false,
};
```

### Alert

- The option `alert` (string) shows a text in the easyCredit alert layout above the checkout component. An example is the message after the processor refused an authorization. The shopper can still start the payment again.
- The component renders the alert as its own `easycredit-checkout` element, because easyCredit hides the submit button of an element that has an alert. Only the second element submits the payment.
- If the payment method check returns an error, the component ignores the alert. The component shows the error message of the processor instead. If the payment type is hidden, the component renders nothing.
- The component escapes `alert` and all other attribute values, so you can send an error message as it is.

### Checkout error callback

The checkout component calls `onError` when `POST /payments` answers with an error status and a JSON body. `onError` then gets the parsed error body of the processor, with `statusCode`, `message` and `errors`. For the format, see [Error responses](./ErrorResponses.md). The value is not an `Error` object.

The processor messages are not always for shoppers. Show your own text for the codes that you know.

The component does not call `onError` in these cases:

- A network error stops the request.
- The response body is not JSON, for example the HTML body of a gateway `502` or `504`.
- A success response has a body that is not JSON.

In these cases, the promise of `submit()` rejects, and `onLoading` has already run. If your shop calls `submit()` itself, catch the rejection, stop your loading state and show your own message. If the submit button of the easyCredit form starts the submit, nothing catches the rejection. The browser console then shows the error, and the shopper gets no message.

### Pay by invoice as a separate payment method

- Build a second checkout component with `paymentType: 'BILL_PAYMENT'`. Build a label with `{ paymentType: 'BILL_PAYMENT' }`. You can mount both payment methods on the same page. Give each payment method its own container.
- If `paymentType` is not `INSTALLMENT_PAYMENT` or `BILL_PAYMENT`, the builder throws an error.
- Pay by invoice is available only for private persons. For both payment types, the billing and the shipping address must be identical and in Germany. If the cart breaks one of these rules, the checkout component shows an error message. For all rules, see [Payment type availability](./GetPaymentMethod.md#payment-type-availability).

```ts
const [labelBuilder, checkoutBuilder] = await Promise.all([
  enabler.createLabelBuilder(),
  enabler.createCheckoutBuilder(),
]);

for (const [paymentType, elementId] of [
  ["INSTALLMENT_PAYMENT", "easycredit-checkout"],
  ["BILL_PAYMENT", "easycredit-bill-checkout"],
] as const) {
  // Assumes: enabler as above. checkoutOptions: the options of the checkout snippet above, without paymentType.
  const checkoutComponent = checkoutBuilder.build({
    ...checkoutOptions,
    paymentType,
  });

  if (!(await checkoutComponent.isAvailable?.())) {
    continue; // do not offer this payment method
  }

  // show the payment option, then mount the label and the checkout into it
  await labelBuilder.build({ paymentType }).mount(`#${elementId}-label`);
  await checkoutComponent.mount(`#${elementId}`);
}
```

The example uses TypeScript. If you use plain JavaScript, remove `as const`.

## Summary component

- The component uses the [easyCredit Label component](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/checkout-label--docs) and the [easyCredit Checkout component](https://netzkollektiv.com/docs/easycredit-components/?path=/docs/checkout-checkout--docs).
- The code is in [summary.component.ts](../assets/src/components/summary.component.ts).
- The summary shows the payment type of the payment, installment or pay by invoice. The summary uses `paymentType` from [Get Payment](./GetPayment.md). This is the final type from easyCredit.
- The shopper can switch the type on the easyCredit page, see [Create Payment](./CreatePayment.md#switching-on-the-easycredit-page). If easyCredit then reports a different type, the summary renders the new type. The type that you built the component with has no effect in this case.
- If the response has no `paymentType` (for example, an error), the summary uses the optional `paymentType` build option. If you do not set this option, the summary uses installment. Send the payment type that the shopper selected. Then the summary does not show an error under the installment label.

To use this component, add this snippet to your shop:

```js
// Assumes: Enabler is loaded, see Before you start. Your shop provides these values:
// sessionId: the checkout session ID. paymentId: the ID of the commercetools payment.
const enabler = new Enabler({
  processorUrl: 'https://<processor-url>',
  sessionId: sessionId, // The checkout session ID
});

async function mountSummary() {
  const summaryComponentBuilder = await enabler.createSummaryBuilder();
  const summaryComponent = summaryComponentBuilder.build({
    paymentId: paymentId,
    paymentType: 'BILL_PAYMENT', // optional, 'INSTALLMENT_PAYMENT' (default) or 'BILL_PAYMENT'
  });

  try {
    await summaryComponent.mount('#easycredit-summary'); // The place to display the component
  } catch (error) {
    console.error('failed to mount', error);
  }
}

mountSummary();
```

The component asks the connector for the payment. When the summary renders, it looks like this image: ![easyCredit Summary component](./assets/easycredit-summary.png)

## Express button component

- The component uses the `easycredit-express-button` web component of easyCredit. For the payment flow behind it, see [Create Express Payment](./CreateExpressPayment.md) and [Express Return](./ExpressReturn.md).
- The code is in [express.component.ts](../assets/src/components/express.component.ts).
- The component starts an express checkout from the product page (PDP) or the cart. The shopper enters name and address on the easyCredit page.
- To show the button, set `EXPRESS_BUTTON_ENABLED` to `1` and set `WEBSHOP_ID` correctly. `EXPRESS_BUTTON_VISIBILITY` selects the pages. For the values, see [Configure processor settings](../processor/README.md#configure-processor-settings). `WIDGET_ENABLED` has no effect on the button.
- These settings control only the button. The express endpoints do not check these settings.
- In TypeScript, `createExpressButtonBuilder` is an optional member of the enabler type. Thus the snippets call it with `?.()`.

To use this component, add this snippet to your shop:

```js
// Assumes: Enabler is loaded, see Before you start. Your shop provides these values:
// sessionId: the checkout session ID. amount: the amount in EUR major units, for example 599.9.
// This snippet is for the cart. For the product page, see Product page below.
const enabler = new Enabler({
  processorUrl: 'https://<processor-url>',
  sessionId: sessionId, // On the PDP, sessionId can be empty: prepareCart supplies the session, see Product page.
});

async function mountExpressButton() {
  const container = document.querySelector('#easycredit-express-cart');
  const expressBuilder = await enabler.createExpressButtonBuilder?.();
  if (!expressBuilder) {
    container.hidden = true;
    return;
  }

  const expressButton = expressBuilder.build({
    placement: 'CART', // 'PDP' or 'CART'. PDP needs prepareCart and productTypeId, see Product page.
    amount: amount,
    redirectLinks: {
      urlSuccess: window.location.origin + '/checkout?step=review&express=1', // your confirm page
      urlCancellation: window.location.origin + '/cart?status=cancelled',
      urlDenial: window.location.origin + '/cart?status=denied',
    },
    onLoading: () => {}, // optional, for example show a spinner
    onError: (error) => console.error('onError', error), // see Errors
    onSuccess: (response) => window.location.replace(response.redirectUrl),
  });

  // The place to display the component: a selector or the element. For the result, see Mount and click behavior.
  const rendered = await expressButton.mount(container);
  container.hidden = !rendered; // Hide without a button, show with one
}

mountExpressButton();
```

### Options

| Option | Required | Description |
| --- | --- | --- |
| `placement` | yes | `PDP` or `CART`. The value selects the payment type check and the visibility setting. |
| `amount` | yes | The amount in EUR major units. If the value is not a finite number, or is 0 or less, the component does not render the button and sends no request. On the PDP, the value is the gross price of one unit, because the quantity is always 1. |
| `productTypeId` | no | PDP only, ignored on the cart: the ID of the commercetools product type of the product, for example `product.productType.id`. The value must be the UUID, not the product type key. For any other value, the processor answers `400`, and the button does not render. The component logs the status in the console. The processor drops the payment types that exclude this product type. Always send this option on the PDP. Without it, the button also shows payment types that the product excludes. The click then fails with `BillPaymentExcludedItems` or `InstallmentPaymentExcludedItems`. The only sign before the click is one `console.warn`. |
| `redirectLinks` | yes | `urlSuccess`, `urlCancellation` and `urlDenial`. They follow the rules in [Create Express Payment](./CreateExpressPayment.md). |
| `prepareCart` | on `PDP` | A function that empties the cart, puts only this product in it and returns the checkout session ID of that cart. Required on the PDP: without it, `mount()` renders nothing, resolves to `false` and logs an error to the console. Optional on the cart. See [Product page](#product-page). |
| `fullWidth` | no | If `true`, the button fills the width of its container. Default: the fixed width of easyCredit, centered. The component sets `full-width` on every element that it renders, also after `setAmount()` and after a failed start. Do not set the attribute yourself, because the next element does not have it. |
| `onLoading` | no | Called when the shopper clicks the button, before any request. |
| `onError` | yes | Called with an `ExpressButtonError`, see [Errors](#errors). |
| `onSuccess` | yes | Called with the response of `POST /payments/express`. Send the shopper to `redirectUrl`. |

### Which payment types the button shows

- Both placements read `GET /operations/widget-enabled`. The button shows only if all of these are true: `expressButtonEnabled` is `true`, `expressButtonVisibility` is the placement or `PDP_AND_CART`, and the response has a `webShopId`.
- `PDP`: the button shows the `paymentTypes` of `widget-enabled`. The button does not check the cart. If the amount is outside the [merchant amount limits](./GetPaymentMethod.md#merchant-amount-limits) of a type (`amountLimits`), the button drops this type. The easyCredit web component applies its own limits.
- `PDP` with `productTypeId`: the component sends the ID as `GET /operations/widget-enabled?productTypeId=<uuid>`. The processor reads the product type only if the express button is enabled and `EXPRESS_BUTTON_VISIBILITY` is `PDP` or `PDP_AND_CART`.
- The processor then drops each payment type that excludes the product type, as the checkout does (`BILL_PAYMENT_EXCLUDED_PRODUCT_TYPES`, `INSTALLMENT_PAYMENT_EXCLUDED_PRODUCT_TYPES`). A button with only installment stays. If no type is left, the button does not render.
- If the product type lookup fails or takes too long, the processor hides the payment types that have configured exclusions. The processor does not repeat a failed lookup for 30 seconds.
- `POST /payments/express` checks the cart again. Thus a wrong filter can only show a button that fails on click.
- `CART`: the button keeps a payment type only if `GET /payments/express/payment-method` answers `200` for the cart of the session. See [Check the payment types](./CreateExpressPayment.md#check-the-payment-types).
- If no payment type is left, the button does not render.

### Mount and click behavior

- `mount()` resolves to `true` or `false` by the rule of the widget, see [Widget component](#widget-component). In the cart, the button adds its element after the check of the payment types.
- If the result is `false`, the component removed any earlier button from the container. The exception is a later mount that now controls the container, see below. Hide the container on `false` and show the container again on `true`. Show your placeholder until `mount()` resolves.
- The new button stays hidden until the new button has rendered. An earlier button stays until then, so the page does not jump.
- The container must exist when you call `mount()` and stay in the DOM until `mount()` resolves. `mount()` accepts a selector or the element. The component finds the container before its first request and renders the button into that element.
- A second `mount()` in the same container replaces the button. On the PDP, use [`setAmount`](#set-the-amount-on-the-product-page) for a new amount. On the cart, call `mount()` again for each new amount.
- If two mounts overlap, only the mount that started last changes the container. The earlier mount resolves with the result of the latest mount. Thus you can apply every result to show or hide the container.
- Do not mount the button inside a `<form>`. The web component also fires a deprecated `submit` event that bubbles.
- While an earlier click is still running, the component ignores a new click.
- On click, the component calls `prepareCart` (always on the PDP, on the cart if set). Then the component sends `POST /payments/express` with the selected payment type and `redirectLinks`, and calls `onSuccess` or `onError`.
- The component sends only the payment type to the connector. The component does not send the number of installments that the shopper selected in the easyCredit modal.
- After the shopper accepts, the easyCredit modal stays open. If the browser has not left the page after 10 seconds, easyCredit shows its own alert and closes the modal. The alert says that easyCredit payment is not possible at the moment.
- Thus `prepareCart`, `POST /payments/express` and the redirect in `onSuccess` must finish within 10 seconds.
- The alert of easyCredit is the global `window.alert`, and nobody can cancel its timer. Thus the component wraps `window.alert` for the whole page. The wrapper blocks only the exact easyCredit text and forwards every other alert.
- The wrapper stays for 11 seconds after the latest accept. Then the wrapper restores the original, unless another script has replaced `window.alert` in the meantime. This is a workaround until easyCredit offers a way to cancel the alert.
- After an error, the shopper sees only the message of your `onError` handler. The component immediately replaces the button with a new button and does not wait for the render, because the new element closes the easyCredit modal.
- The component drops a button for a new amount that still waits to render. The shopper can click again.

### Errors

`onError` always gets an `ExpressButtonError`. This value is never an `Error` object. If your shop checks `instanceof Error`, read `errors` instead.

```ts
type ExpressButtonError = {
  statusCode?: number;
  errors: { code: string; message: string }[];
  cause?: unknown; // The raw error, for logging only. Do not show it.
};
```

| Case | `statusCode` | `errors` |
| --- | --- | --- |
| The processor answers with an error body that has an `errors` array | the HTTP status | the `errors` of the processor, for example `PaymentTypeNotAvailable` |
| The error body is not JSON or has no `errors` (for example a gateway `502` or `504`) | the HTTP status | one entry with the code `UnexpectedResponse` |
| A network error, an error in `prepareCart`, an unknown payment type, or a success response whose body is not valid JSON | none | one entry with the code `ExpressInitFailed` |

For `UnexpectedResponse` and `ExpressInitFailed`, `message` is fixed and German. The processor messages are not for shoppers. Show your own text for the codes that you know. For all other codes, show the fixed German message: "Die Zahlung mit easyCredit konnte nicht gestartet werden. Bitte versuchen Sie es erneut oder wählen Sie eine andere Zahlungsart."

### Set the amount on the product page

- `setAmount(amount)` changes the amount of a mounted PDP button without a new `mount()`. When the shopper selects another variant, call this method. The method returns a `Promise<boolean>`: `true` if a button shows, `false` if not.
- On the cart, the method rejects with an error. Mount the cart button again instead, because the payment types of this button come from a check of the cart.
- The method applies the merchant amount limits again and replaces the button with a new button for the new amount. The old button stays until the new button has rendered. The promise resolves then, by the rule of `mount()`. An open easyCredit modal closes, because the modal calculates its total only once.
- If no type is left, the method removes the button and resolves `false`. If the amount is not a finite number, or is 0 or less, the method does the same. A later valid amount renders the button again.
- If you call the method again before the new button has rendered, only the latest amount shows. Every call resolves with the result of the latest call. Until the new button has rendered, the old button stays clickable with the old amount. When the easyCredit script has loaded, the render takes milliseconds.
- If you call the method before `mount()` has finished, the method waits for the mount. If the amount changed in the meantime, the method then shows the button for the latest amount.
- If the last mount got no usable configuration, `setAmount` loads the configuration again with one `GET /operations/widget-enabled`. This occurs in these cases: the express button is off, the visibility does not include the PDP, the request failed, or the amount was not a finite number at mount.
- If easyCredit did not answer in time at mount, the processor sends no payment types. The button then stays hidden until the next `mount()`.
- If a later mount now controls the container, the method changes nothing and resolves with the result of that mount.
- The method does not change `amount` in your options.
- A new product (for example after a navigation in a single-page app) needs a new `build()` and `mount()`, because the product type and `prepareCart` change too.

```js
// On variant change: send the gross price of one unit.
const shown = await expressButton.setAmount(newAmount);
document.querySelector('#easycredit-express-pdp').hidden = !shown;
```

### Product page

- On the PDP, `prepareCart` is required. Also send `productTypeId`.
- `POST /payments/express` charges the whole cart of the session, but the button shows the price of this product. Thus `prepareCart` must empty the cart and put only this product in it, quantity 1. This is a requirement of easyCredit (TeamBank).
- The function returns the checkout session ID of this cart, and the component sends the express request with this session ID.
- The function runs on every click, also when the shopper clicks again after `onError`. The function must be idempotent: after each run, the cart holds exactly this product, quantity 1.
- `prepareCart` runs when the shopper clicks, not when you build the button. Read the selected variant inside the function, because the shopper can change the variant after `build()`.
- An error in the function goes to `onError` with the code `ExpressInitFailed`.

These options replace `placement` in the cart snippet above. Mount the button into `#easycredit-express-pdp`.

```js
placement: 'PDP',
productTypeId: productTypeId, // The UUID of the product type, for example product.productType.id
prepareCart: async () => {
  // Your shop code: remove all line items, then add only the selected variant with quantity 1.
  await replaceCartWithProduct(getSelectedSku()); // Reads the SKU of the selected variant at click time
  return await getSessionId(); // Your BFF call that returns the session of the cart with only this product
},
```

## Mount results

`mount()` of each component returns a promise. The TypeScript types of the label, checkout and summary components declare `mount()` as `void`. Thus `.then()` and `.catch()` on the result do not compile in TypeScript. Use `await` inside `try` and `catch`, as the snippets do.

| Component | The promise resolves to | The promise rejects |
| --- | --- | --- |
| Label | nothing | never. On an error, the component logs `Failed to get EasyCredit label` and renders nothing. |
| Widget | `true` or `false`, see [Widget component](#widget-component) | never |
| Checkout | nothing | on a network error, on a body that is not JSON, for installment without a `webShopId`, and if the container does not exist. See [Availability](#availability). |
| Summary | nothing | on a network error, on a body that is not JSON, and if the container does not exist |
| Express button | `true` or `false`, see [Mount and click behavior](#mount-and-click-behavior) | never |

`submit()` of the checkout component also returns a promise, although the type declares `void`. For the cases when it rejects, see [Checkout error callback](#checkout-error-callback).

<a id="step-3-troubleshooting"></a>

## Troubleshooting

If a component does not show or does not work, open the Console tab of the developer tools of the browser. The components log these messages:

| Message | Cause |
| --- | --- |
| `Failed to get EasyCredit label` | The label could not read `GET /operations/widget-enabled`, or the container does not exist. |
| `Failed to get EasyCredit Widget` | The widget could not read its configuration or render, or the container does not exist. `mount()` resolves `false`. |
| `Failed to get EasyCredit Express Button` | The express button could not read its configuration or render, or the container does not exist. `mount()` resolves `false`. |
| `Failed to get EasyCredit Express Button config <status>.` | `GET /operations/widget-enabled` answered with an error status. If the message adds a hint about `productTypeId`, check that the value is a UUID. |
| `EasyCredit Express Button: prepareCart is required on the PDP` | The PDP button has no `prepareCart`, see [Product page](#product-page). |
| `EasyCredit Express Button: productTypeId is missing, product type exclusions are not applied.` | The PDP button has no `productTypeId`, see [Options](#options). |
| `easyCredit express callback threw` | Your `onError` or `onSuccess` handler of the express button threw an error. |

The checkout and summary components log nothing. Their `mount()` rejects instead, see [Mount results](#mount-results). If the container does not exist, the error message is `Element not found: <selector>`.

If the widget or the express button is missing only once after a deploy or a cache expiry, see [Pay by invoice in the widget](#pay-by-invoice-in-the-widget).

### Processor and enabler of different versions

Deploy the processor and the enabler from the same build. The asset URL can serve an enabler of another version than the processor, for example after a rollback or before the deploy of an upgrade. Then these symptoms occur:

| Symptom | Cause |
| --- | --- |
| Pay by invoice never shows in the checkout. | An older processor ignores the `paymentType` query parameter of [Get Payment Method](./GetPaymentMethod.md) and answers with the installment checks. |
| The checkout answers `InvalidAmount` for an amount that the widget offered. | An older enabler ignores `amountLimits`, so the widget offers a payment type outside the merchant amount limits. |
| The widget always offers installment. | An older processor does not send `paymentTypes`, and the easyCredit component then defaults to installment. |
| The express button stays hidden. | An older processor does not send the express fields of `GET /operations/widget-enabled`. |
| A click on the express button on the product page fails with `BillPaymentExcludedItems` or `InstallmentPaymentExcludedItems`. | An older processor ignores `productTypeId`, so the button shows for an excluded product type. |

To check if a deployed processor supports the `paymentType` parameter, send `GET /payments/payment-method/{cartId}?paymentType=UNKNOWN` with a valid session. A processor that supports the parameter returns `400 InvalidField`. An older processor ignores the parameter and answers with the installment checks.
