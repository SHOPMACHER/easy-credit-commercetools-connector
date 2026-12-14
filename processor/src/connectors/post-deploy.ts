import 'dotenv/config';
import { assertString } from '../utils/assert.utils';
import { updateCustomObject } from '../commercetools/customObject.commercetools';
import {
  EASYCREDIT_CONNECTOR_KEY,
  EASYCREDIT_CONNECTOR_URL,
  getPaymentCustomTypeKey,
  getTransactionCustomTypeKey,
} from '../utils/constant.utils';
import {
  createOrUpdatePaymentCustomType,
  createOrUpdateTransactionCustomType,
} from '../commercetools/customFields.commercetools';
import { deleteOrderShippedExtension, upsertOrderShippedExtension } from '../commercetools/extension.commercetools';
import { isShipmentStateCaptureEnabled } from '../utils/config.utils';
import { buildExtensionUrl, getExtensionSecret } from '../utils/extension.utils';

const CONNECT_APPLICATION_URL_KEY = 'CONNECT_SERVICE_URL';

export async function postDeploy(_properties: Map<string, unknown>) {
  const applicationUrl = _properties.get(CONNECT_APPLICATION_URL_KEY);

  assertString(applicationUrl, CONNECT_APPLICATION_URL_KEY);

  await updateCustomObject({
    container: EASYCREDIT_CONNECTOR_KEY,
    key: EASYCREDIT_CONNECTOR_URL,
    value: applicationUrl,
  });

  const transactionCustomTypeKey = getTransactionCustomTypeKey();
  await createOrUpdateTransactionCustomType(transactionCustomTypeKey);
  await createOrUpdatePaymentCustomType(getPaymentCustomTypeKey());

  if (isShipmentStateCaptureEnabled()) {
    await upsertOrderShippedExtension(buildExtensionUrl(applicationUrl), `Bearer ${getExtensionSecret()}`);
  } else {
    await deleteOrderShippedExtension();
  }
}

export async function runPostDeployScripts() {
  try {
    const properties = new Map(Object.entries(process.env));
    await postDeploy(properties);
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write(`Post-deploy failed: ${error.message}\n`);
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  runPostDeployScripts();
}
