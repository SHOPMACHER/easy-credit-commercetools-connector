import 'dotenv/config';
import { deleteOrderShippedExtension } from '../commercetools/extension.commercetools';

// Otherwise commercetools keeps calling a removed URL and every Shipped update fails.
export async function preUndeploy() {
  await deleteOrderShippedExtension();
}

export async function runPreUndeployScripts() {
  try {
    await preUndeploy();
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write(`Pre-undeploy failed: ${error.message}\n`);
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  runPreUndeployScripts();
}
