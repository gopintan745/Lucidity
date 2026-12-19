import assert from 'node:assert/strict';
import test from 'node:test';

import { runDispatchJobId } from '@lucidity-runtime/contracts';
import { redisConnection } from '../dist/redis-connection.js';

const runId = '00000000-0000-0000-0000-000000000022';

test('dispatch IDs are stable for a generation and change for a new generation', () => {
  assert.equal(runDispatchJobId(runId, 1), `run-${runId}-g1`);
  assert.notEqual(runDispatchJobId(runId, 1), runDispatchJobId(runId, 2));
});

test('Redis connection parsing rejects unsupported protocols and invalid databases', () => {
  assert.throws(() => redisConnection('http://localhost:6379'), /redis:/);
  assert.throws(() => redisConnection('redis://localhost/not-a-database'), /database number/);
  assert.equal(redisConnection('redis://localhost:6379/2').db, 2);
});
