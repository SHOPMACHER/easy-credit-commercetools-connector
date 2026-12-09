import { Extension, ExtensionDestination, ExtensionTrigger } from '@commercetools/platform-sdk';
import { createApiRoot } from '../client/create.client';
import { log } from '../libs/logger';
import { isShipmentStateCaptureEnabled } from '../utils/config.utils';
import { ORDER_SHIPPED_EXTENSION_KEY, ORDER_SHIPPED_EXTENSION_TIMEOUT_MS } from '../utils/constant.utils';

const EXPANSION_PATHS = ['paymentInfo.payments[*]'];

const TRIGGERS: ExtensionTrigger[] = [
  {
    resourceTypeId: 'order',
    actions: ['Update'],
    // Without `is defined`, the predicate fails and blocks every update of an order that has no shipmentState yet.
    condition: 'shipmentState is defined and shipmentState = "Shipped" and shipmentState has changed',
  },
];

const statusOf = (error: unknown): number | undefined => (error as { statusCode?: number })?.statusCode;

const extensionByKey = () => createApiRoot().extensions().withKey({ key: ORDER_SHIPPED_EXTENSION_KEY });

const findExtension = async (): Promise<Extension | undefined> => {
  try {
    const { body } = await extensionByKey().get().execute();
    return body;
  } catch (error: unknown) {
    if (statusOf(error) === 404) {
      return undefined;
    }
    throw error;
  }
};

export const upsertOrderShippedExtension = async (url: string, headerValue: string): Promise<void> => {
  const destination: ExtensionDestination = {
    type: 'HTTP',
    url,
    authentication: { type: 'AuthorizationHeader', headerValue },
  };
  const existing = await findExtension();

  if (!existing) {
    await createApiRoot()
      .extensions()
      .post({
        body: {
          key: ORDER_SHIPPED_EXTENSION_KEY,
          destination,
          triggers: TRIGGERS,
          timeoutInMs: ORDER_SHIPPED_EXTENSION_TIMEOUT_MS,
          expansionPaths: EXPANSION_PATHS,
        },
      })
      .execute();
    return;
  }

  await extensionByKey()
    .post({
      body: {
        version: existing.version,
        actions: [
          { action: 'changeDestination', destination },
          { action: 'changeTriggers', triggers: TRIGGERS },
          { action: 'setTimeoutInMs', timeoutInMs: ORDER_SHIPPED_EXTENSION_TIMEOUT_MS },
          { action: 'setExpansionPaths', expansionPaths: EXPANSION_PATHS },
        ],
      },
    })
    .execute();
};

// A 403 lookup with CAPTURE_TRIGGER=API means the client lacks manage_extensions, so the extension was likely never
// registered. With CT_SHIPMENT_STATE it likely exists, and leaving it behind would block every Shipped update.
export const deleteOrderShippedExtension = async (): Promise<void> => {
  let existing: Extension | undefined;
  try {
    existing = await findExtension();
  } catch (error: unknown) {
    if (statusOf(error) === 403 && !isShipmentStateCaptureEnabled()) {
      log.info('Order shipped extension not looked up, the API client lacks manage_extensions');
      return;
    }
    throw error;
  }
  if (!existing) {
    log.info('No order shipped extension to delete');
    return;
  }
  try {
    await extensionByKey()
      .delete({ queryArgs: { version: existing.version } })
      .execute();
  } catch (error: unknown) {
    if (statusOf(error) !== 404) {
      throw error;
    }
  }
};
