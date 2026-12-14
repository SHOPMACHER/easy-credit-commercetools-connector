import { Errorx, ErrorxOpts } from '@commercetools/connect-payments-sdk';
import { ErrorCode } from '../../utils/constant.utils';

export class ConnectorError extends Errorx {
  constructor(opts: Omit<ErrorxOpts, 'code'> & { code: ErrorCode }) {
    super(opts);
  }
}
