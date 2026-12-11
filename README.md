# COMMERCETOOLS EASYCREDIT CONNECTOR

[![Project Status: Active: The project has reached a stable, usable state and is being actively developed.](https://www.repostatus.org/badges/latest/active.svg)](https://www.repostatus.org/#active)
[![GitHub Actions](https://github.com/SHOPMACHER/easy-credit-commercetools-connector/actions/workflows/build.yml/badge.svg)](https://github.com/SHOPMACHER/easy-credit-commercetools-connector/actions/workflows/build.yml/badge.svg)
[![GitHub Actions](https://github.com/SHOPMACHER/easy-credit-commercetools-connector/actions/workflows/audit.yml/badge.svg)](https://github.com/SHOPMACHER/easy-credit-commercetools-connector/actions/workflows/audit.yml/badge.svg)
[![Coverage](https://sonarqube.shopmacher.cloud/api/project_badges/measure?project=easy-credit-connector&metric=coverage&token=sqb_cfc24c1871abd4b576cebc86b16b25fb69072e84)](https://sonarqube.shopmacher.cloud/dashboard?id=easy-credit-connector)
[![Maintainability Rating](https://sonarqube.shopmacher.cloud/api/project_badges/measure?project=easy-credit-connector&metric=sqale_rating&token=sqb_cfc24c1871abd4b576cebc86b16b25fb69072e84)](https://sonarqube.shopmacher.cloud/dashboard?id=easy-credit-connector)
[![Security Rating](https://sonarqube.shopmacher.cloud/api/project_badges/measure?project=easy-credit-connector&metric=security_rating&token=sqb_cfc24c1871abd4b576cebc86b16b25fb69072e84)](https://sonarqube.shopmacher.cloud/dashboard?id=easy-credit-connector)
[![Quality Gate Status](https://sonarqube.shopmacher.cloud/api/project_badges/measure?project=easy-credit-connector&metric=alert_status&token=sqb_cfc24c1871abd4b576cebc86b16b25fb69072e84)](https://sonarqube.shopmacher.cloud/dashboard?id=easy-credit-connector)

![commercetools logo](https://unpkg.com/@commercetools-frontend/assets/logos/commercetools_primary-logo_horizontal_RGB.png)

This connector adds the easyCredit payment methods to a commercetools shop in Germany.

easyCredit-Ratenkauf is an installment payment. easyCredit checks the credit of the shopper online and immediately. easyCredit carries the risk of payment default. You can receive your payment after three days.

easyCredit has many years of experience in liquidity management, and its customers are highly satisfied.

The connector also supports easyCredit-Rechnung (pay by invoice). This is a second payment method for physical goods, with its own checkout component.

## Advantages for the merchant

- **Simple** - The connector is easy to integrate.

- **Fair** - The pricing model is simple and transparent.

- **Secure** - Maximum protection of payment data is the top priority.

## Advantages for the shopper

- **Immediate** - The credit decision is immediate in the payment process. No PostIdent procedure is necessary.

- **Fair** - The installment price is clear, with no hidden costs or fees.

- **Flexible** - The shopper can repay early and can take payment breaks.

## Product details

- **Purchase amounts**: easyCredit defines them for each webshop. In the connector, you can only narrow them for each payment type, see [Merchant amount limits](./docs/GetPaymentMethod.md#merchant-amount-limits). If the connector cannot load the easyCredit webshop configuration, it offers no easyCredit payment method.

- **Terms**: 2 to 60 months. The shopper selects the term freely.

- **Where to use it**: in German online stores

## 📔 Supported features

### Installment payment

Installment payment is on by default. If easyCredit has activated installment payment for the webshop, the connector offers it. To offer pay by invoice only, set `INSTALLMENT_PAYMENT_ENABLED=0`. You can exclude product types and custom line items from installment payment and narrow its order value limits. If the connector cannot reach easyCredit, it offers no easyCredit payment method. For the settings, see [Configure processor settings](./processor/README.md#configure-processor-settings) and [Payment type availability](./docs/GetPaymentMethod.md#payment-type-availability).

- [Create payments](/docs/CreatePayment.md)
- [Authorize payments](/docs/AuthorizePayment.md)
- [Capture payments](/docs/CapturePayment.md)
- [Refund payments](/docs/RefundPayment.md)

### Pay by invoice (easyCredit-Rechnung)

The checkout offers pay by invoice as a separate payment method. It has its own label and checkout widget. The backend creates and authorizes transactions with `paymentType: BILL_PAYMENT`. To use pay by invoice, set `BILL_PAYMENT_ENABLED=1`. Make sure that easyCredit activates pay by invoice for the webshop. Pay by invoice is only for physical goods.

You can exclude product types and custom line items from pay by invoice and narrow its order value limits. For the settings, see [Configure processor settings](./processor/README.md#configure-processor-settings).

For the component, see [Pay by invoice as a separate payment method](./docs/WebComponents.md#pay-by-invoice-as-a-separate-payment-method). For the API, see [Create payments](/docs/CreatePayment.md).

### Express checkout

The shopper starts easyCredit from the product page or the cart. The shopper enters customer data and address on the easyCredit page. The connector copies this data to the cart.

Both payment methods work with express. Your shop authorizes the payment and creates the order as in the regular checkout. For the integration, follow [Express checkout](./docs/CommercetoolsFrontendIntegration.md#express-checkout) in the integration guide. For an existing deployment, first follow [Upgrade to 1.2.0](./CHANGELOG.md#upgrade-to-120).

- **Button:** `createExpressButtonBuilder()` of the enabler renders `<easycredit-express-button>`. On the product page, your `prepareCart` empties the cart, adds the product with quantity 1 and returns the checkout session ID. See [Express button component](./docs/WebComponents.md#express-button-component).
- **Settings:** Set `EXPRESS_BUTTON_ENABLED` and `EXPRESS_BUTTON_VISIBILITY` as the last step of the integration, see [Configure processor settings](./processor/README.md#configure-processor-settings).
- **Return:** on the page behind `urlSuccess`, call `POST /payments/express/{paymentId}/return` before you show the summary. See [Express Return](./docs/ExpressReturn.md).
- **Authorize errors:** express payments have their own authorize errors. See [Authorize and create the order](./docs/CommercetoolsFrontendIntegration.md#authorize-and-create-the-order).

### Widget, limits and cart checks

- **Widget visibility per page.** `WIDGET_VISIBILITY` shows the widget on the product page, in the cart or on both. See [Placement](./docs/WebComponents.md#placement).
- **Merchant amount limits.** `*_MIN_AMOUNT` and `*_MAX_AMOUNT` narrow the easyCredit order value limits for each payment type. See [Merchant amount limits](./docs/GetPaymentMethod.md#merchant-amount-limits).
- **Cart freeze at authorization.** The shopper can change the cart while the easyCredit page is open. Authorization freezes the cart and checks the cart again. If the cart changed, authorization fails and the shopper starts the payment again. See [Cart freeze](./docs/CreatePayment.md#cart-freeze).
- **Address check at authorization.** If the billing or shipping address changed after Create Payment, a regular payment fails at authorization with `400 AddressChangedAfterApproval`. See [Authorize Payment](./docs/AuthorizePayment.md#workflow).

## Prerequisite

1. A commercetools Composable Commerce project.
2. Access to the commercetools Session API. The connector uses checkout sessions. You do not need to enable commercetools Checkout. The key of a Checkout application is optional. See [Checkout application](./docs/CommercetoolsFrontendIntegration.md#checkout-application).
3. An [easyCredit partner account](https://www.easycredit.de/) with a webshop ID and an API password. easyCredit must activate the payment methods that you offer.

The [commercetools Frontend integration guide](./docs/CommercetoolsFrontendIntegration.md#configuration) gives the configuration steps for the connector and for your frontend.

## Deploy and upgrade

Deploy the connector with commercetools Connect. To manage connectors in the Merchant Center, you must be a member of the Administrators team of the organization. Open the Connect marketplace: click the profile icon, select **Manage organizations & teams**, select the organization and click the **Connect** tab. See [Connect in the Merchant Center](https://docs.commercetools.com/merchant-center/connect).

This section covers the installation in commercetools Connect. Do these steps in this order:

1. Create the connector API client in your commercetools project. Give it the scopes of `CTP_SCOPES`, see [Configure processor settings](./processor/README.md#configure-processor-settings). Record the client ID and the client secret.
2. Install the connector in one of the two ways below. During the installation, enter the configuration of the `processor` application. Set `CTP_PROJECT_KEY`, `CTP_CLIENT_ID`, `CTP_CLIENT_SECRET`, `CTP_SCOPES`, `WEBSHOP_ID` and `API_PASSWORD`.
   - The `CTP_*` URLs have defaults for the region `europe-west1.gcp`. For another region, also set `CTP_REGION`, `CTP_API_URL`, `CTP_AUTH_URL`, `CTP_SESSION_URL`, `CTP_JWKS_URL` and `CTP_JWT_ISSUER`.
   - `CTP_SESSION_URL` and `WIDGET_ENABLED` are also required, but these settings have defaults. If your shop needs no other values, keep the defaults.
   - For all variables and example values, see the [processor README](./processor/README.md#configure-processor-settings).
3. Get the URLs of the two applications: `processor` (the processor URL) and `assets` (the asset URL). Read them from `applications[*].url` of [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment).
4. Register the notification URL in the easyCredit merchant portal, see [Notification URL](./docs/CommercetoolsFrontendIntegration.md#notification-url).
5. Configure your shop, see the [commercetools Frontend integration guide](./docs/CommercetoolsFrontendIntegration.md). For the settings and checks that your shop needs for the two URLs, see [Connector deployment](./docs/CommercetoolsFrontendIntegration.md#connector-deployment) in the guide.

The two ways to install the connector:

- **Public connector from the Connect marketplace.** The marketplace lists the connector as **EasyCredit Connector**. Install the connector, see [Install a Public Connector](https://docs.commercetools.com/merchant-center/connect#install-a-public-connector). Use release `1.2.0` or later. After the installation, read the deployment with [Get Deployment](https://docs.commercetools.com/connect/deployments#get-deployment). `connector.repository.tag` shows the release tag.
- **Organization connector from this repository.** If you must deploy a specific release tag yourself, use this option:
  1. Create a connector from the repository `https://github.com/SHOPMACHER/easy-credit-commercetools-connector` and the tag of the release, for example `v1.2.0`. In the Merchant Center, see [Create an Organization Connector](https://docs.commercetools.com/merchant-center/connect#create-an-organization-connector). With the Connect API, create a ConnectorStaged with `repository.url` and `repository.tag`, see [Create a ConnectorStaged](https://docs.commercetools.com/connect/getting-started#create-a-connectorstaged).
  2. Publish the connector. For tests, request the preview. For your production projects, publish the connector for private use. Certification is necessary only for a listing in the marketplace. See [Publish an Organization Connector](https://docs.commercetools.com/merchant-center/connect#publish-an-organization-connector).
  3. Install the connector, see [Install an Organization Connector](https://docs.commercetools.com/merchant-center/connect#install-an-organization-connector).

To upgrade an existing deployment, see [Upgrading](#upgrading).

To test the API with Postman, Bruno or Insomnia, see the [API collection](./docs/postman/README.md).

## Integration guide

The [commercetools Frontend integration guide](./docs/CommercetoolsFrontendIntegration.md) is the entry point for the integration. It shows how to connect a commercetools Frontend project to the connector. The guide covers the checkout session, the enabler, authorization, order creation, capture and refund.

An order can hold more than one easyCredit payment, because cancelled or switched attempts stay as `Failure`. To find the payment that the shopper used, see [Find the used payment](./docs/CommercetoolsFrontendIntegration.md#find-the-used-payment).

The connector does not include the [order recovery job](./docs/CommercetoolsFrontendIntegration.md#order-recovery-job). Your shop must run this job. Before you go live, do the checks of [Test and go live](./docs/CommercetoolsFrontendIntegration.md#test-and-go-live). For errors, see [Troubleshooting](./docs/CommercetoolsFrontendIntegration.md#troubleshooting) and [Error responses](./docs/ErrorResponses.md). If your shop does not use commercetools Frontend, see [Shops without commercetools Frontend](./docs/CommercetoolsFrontendIntegration.md#shops-without-commercetools-frontend).

## Upgrading

Follow the upgrade notes of the new release in the [changelog](./CHANGELOG.md). For release 1.2.0, see [Upgrade to 1.2.0](./CHANGELOG.md#upgrade-to-120). The upgrade has two paths, each with one deploy: [From 1.1.0](./CHANGELOG.md#from-110) and [From 1.0.x](./CHANGELOG.md#from-10x). The notes give the order of all steps, including the redeploy.

## 📐 Architecture Principles

This repository has two standalone modules that interact with commercetools and easyCredit.
A complete integration needs both modules. For more information, read the README files of the modules:

- [Assets](/assets/README.md)
- [Processor](/processor/README.md)

![Payment flow](./docs/assets/payment-flow.png "Payment flow")

## 🤝 Contributing

The maintainers of this repository welcome contributions.

For information on how to contribute to this repository, read these files:

- [Contributing guideline](/docs/CONTRIBUTING.md)
- [Issue template](/docs/IssueTemplate.md)

## 📝 License

Distributed under the MIT License. See [LICENSE](/LICENSE) for more information.

## 📞 Contact

Do you want to use easyCredit-Ratenkauf?

Contact easyCredit at

[sales.ratenkauf@easycredit.de](mailto:sales.ratenkauf@easycredit.de)

[+49 (0) 911 5390 2726](tel:+4991153902726)

Or register here:

[https://partner.easycredit-ratenkauf.de/registrierung](https://partner.easycredit-ratenkauf.de/registrierung)


You must have a valid contract to use the connector.

<div align="center"> <b>Happy Coding! 🚀</b> </div>
