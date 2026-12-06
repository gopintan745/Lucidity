import assert from 'node:assert/strict';
import test from 'node:test';

import { RuntimeContractError, isRetryable, isRuntimeError } from '../dist/index.js';

const timeoutError = {
  code: 'TOOL_TIMEOUT',
  category: 'tool',
  message: 'The tool exceeded its configured timeout',
  retryable: true,
  correlationId: 'correlation-001',
  requestId: 'request-001',
  traceId: 'trace-001',
  details: { timeoutMs: 30_000 },
};

test('runtime errors expose typed retryability and correlation metadata', () => {
  assert.equal(isRuntimeError(timeoutError), true);
  assert.equal(isRetryable(timeoutError), true);
  assert.equal(timeoutError.correlationId, 'correlation-001');
  assert.equal(timeoutError.message.includes('timeout'), true);
});

test('retry behavior is determined by retryable, not message text', () => {
  assert.equal(isRetryable({ retryable: false, message: 'temporary failure' }), false);
  assert.equal(isRetryable({ retryable: true, message: 'permanent-looking failure' }), true);
});

test('RuntimeContractError preserves a safe structured error', () => {
  const error = new RuntimeContractError(timeoutError);

  assert.equal(error.name, 'RuntimeContractError');
  assert.equal(error.code, 'TOOL_TIMEOUT');
  assert.equal(error.category, 'tool');
  assert.equal(error.retryable, true);
  assert.deepEqual(error.toRuntimeError(), timeoutError);
});

test('invalid or incomplete error values are rejected', () => {
  assert.equal(isRuntimeError({ ...timeoutError, retryable: 'yes' }), false);
  assert.equal(isRuntimeError({ ...timeoutError, correlationId: '' }), false);
  assert.equal(isRuntimeError({ ...timeoutError, message: '' }), false);
  assert.equal(isRuntimeError({ code: 'TOOL_TIMEOUT' }), false);
});
