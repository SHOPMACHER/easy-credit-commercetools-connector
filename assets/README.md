# Connector enabler

## Install

Load the enabler at runtime from the asset URL of the deployed connector, see [Load the enabler](../docs/CommercetoolsFrontendIntegration.md#load-the-enabler). For the TypeScript types only, add the npm package `@shopmacher/easy-credit-commercetools-component@^1.2.0` as a development dependency.

## Integrate the components

For the components and examples, see [Web components](../docs/WebComponents.md). For the order of the integration steps, see the [commercetools Frontend integration guide](../docs/CommercetoolsFrontendIntegration.md).

## Development page

`index.html` is a development page for the enabler. The Vite dev server serves it (`npm run dev`). The page imports the source code (`/src/main.ts`), not the deployed bundle. It is not a demo store.
