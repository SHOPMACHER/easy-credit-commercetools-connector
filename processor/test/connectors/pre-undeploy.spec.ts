import { preUndeploy, runPreUndeployScripts } from '../../src/connectors/pre-undeploy';
import { deleteOrderShippedExtension } from '../../src/commercetools/extension.commercetools';

jest.mock('../../src/commercetools/extension.commercetools');

describe('pre-undeploy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('should delete the order shipped extension', async () => {
    await preUndeploy();

    expect(deleteOrderShippedExtension).toHaveBeenCalled();
  });

  it('should fail the undeployment when the extension cannot be deleted', async () => {
    (deleteOrderShippedExtension as jest.Mock).mockRejectedValue(new Error('boom'));
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    try {
      await runPreUndeployScripts();

      expect(process.exitCode).toBe(1);
      expect(stderr).toHaveBeenCalledWith('Pre-undeploy failed: boom\n');
    } finally {
      stderr.mockRestore();
    }
  });
});
