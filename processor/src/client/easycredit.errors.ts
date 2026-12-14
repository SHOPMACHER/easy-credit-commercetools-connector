import { ConnectorError } from '../libs/fastify/connector-error';

// The request may have reached easyCredit without a clear answer, so easyCredit may still book it.
export class ECOutcomeUnknownError extends ConnectorError {}
