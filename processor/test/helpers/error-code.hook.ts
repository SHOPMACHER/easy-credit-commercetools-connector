import { afterEach, expect } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../src/utils/constant.utils';

const listedCodes: string[] = Object.values(ErrorCode);
const violations: string[] = [];

// Registered once per test file that imports this helper, also for servers built inside a test.
// Cleared before the check, so one failed test does not fail the next ones.
afterEach(() => {
  const found = violations.splice(0);
  expect(found).toEqual([]);
});

const check = (payload: unknown): string[] => {
  let body: any;
  try {
    body = JSON.parse(String(payload));
  } catch {
    return ['error response is not JSON'];
  }
  const problems: string[] = [];
  if (typeof body?.statusCode !== 'number') problems.push('error response has no statusCode');
  if (typeof body?.message !== 'string') problems.push('error response has no message');
  if (!Array.isArray(body?.errors) || body.errors.length === 0) {
    problems.push('error response has no errors');
    return problems;
  }
  for (const err of body.errors) {
    if (!listedCodes.includes(err?.code)) problems.push(`error code ${JSON.stringify(err?.code)} is not in ErrorCode`);
  }
  return problems;
};

/**
 * Collects problems of every error response (status 400 and above) of the app.
 * Never throws: a throw inside onSend would turn into a 500 instead of a failed test.
 */
export const addErrorCodeCheck = (app: FastifyInstance): string[] => {
  app.addHook('onSend', async (_req, reply, payload) => {
    if (reply.statusCode >= 400) violations.push(...check(payload));
    return payload;
  });
  return violations;
};
