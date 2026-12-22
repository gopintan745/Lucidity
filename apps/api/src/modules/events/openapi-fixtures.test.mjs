import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { isEventEnvelope } from '@lucidity-runtime/contracts';
import { validateCancelRunInput } from '../../../dist/modules/tasks/cancel-run.validator.js';
import { validateCreateTaskInput } from '../../../dist/modules/tasks/create-task.validator.js';

const fixturesDirectory = join(import.meta.dirname, '..', '..', '..', 'openapi', 'fixtures');

function fixture(name) {
  return JSON.parse(readFileSync(join(fixturesDirectory, name), 'utf8'));
}

test('generated OpenAPI request fixtures agree with create and cancel validators', () => {
  const validCreate = fixture('createTask.request.valid.json');
  assert.equal(validCreate.method, 'POST');
  assert.equal(validCreate.path, '/v1/tasks');
  assert.equal(validateCreateTaskInput(validCreate.body).ok, true);

  const invalidCreate = fixture('createTask.request.invalidPlacement.json');
  const invalidPlacement = validateCreateTaskInput(invalidCreate.body);
  assert.equal(invalidPlacement.ok, false);
  if (!invalidPlacement.ok) {
    assert.equal(invalidPlacement.problem.status, 400);
    assert.equal(invalidPlacement.problem.code, 'VALIDATION_PLACEMENT_INVALID');
  }
  const invalidResponse = fixture('createTask.response.400.invalidPlacement.json');
  assert.equal(invalidResponse.body.status, 400);
  assert.equal(invalidResponse.body.code, 'VALIDATION_PLACEMENT_INVALID');

  const validCancel = fixture('cancelRun.request.withReason.json');
  assert.equal(validateCancelRunInput(validCancel.body).ok, true);
  const invalidCancel = fixture('cancelRun.request.invalidReason.json');
  const invalidReason = validateCancelRunInput(invalidCancel.body);
  assert.equal(invalidReason.ok, false);
  if (!invalidReason.ok) {
    assert.equal(invalidReason.problem.status, 400);
    assert.equal(invalidReason.problem.code, 'VALIDATION_CANCEL_REASON_INVALID');
  }
});

test('generated OpenAPI response fixtures retain public response and SSE envelope shapes', () => {
  const health = fixture('getHealth.response.200.alive.json');
  assert.deepEqual(health.body, { status: 'ok', service: 'api' });

  const ready = fixture('getReadiness.response.200.ready.json');
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.body.dependencies, {
    database: 'available',
    queue: 'available',
  });
  const notReady = fixture('getReadiness.response.503.queueUnavailable.json');
  assert.equal(notReady.status, 503);
  assert.deepEqual(notReady.body.dependencies, {
    database: 'available',
    queue: 'unavailable',
  });

  const created = fixture('createTask.response.201.created.json');
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body).sort(), ['runId', 'taskId']);

  const task = fixture('getTask.response.200.task.json');
  assert.equal(typeof task.body.id, 'string');
  assert.equal(Array.isArray(task.body.runs), true);
  assert.equal('policySnapshot' in task.body, false);

  const run = fixture('getRun.response.200.run.json');
  assert.equal(typeof run.body.id, 'string');
  assert.equal('policySnapshot' in run.body, false);

  const streamRequest = fixture('streamRunEvents.request.example.json');
  assert.equal(streamRequest.headers['Last-Event-ID'], '00000000-0000-4000-8000-000000000021');
  assert.equal(streamRequest.query.after, '00000000-0000-4000-8000-000000000020');
  const stream = fixture('streamRunEvents.response.200.runQueued.json');
  const dataLine = stream.body.split('\n').find((line) => line.startsWith('data: '));
  assert.ok(dataLine);
  assert.equal(isEventEnvelope(JSON.parse(dataLine.slice('data: '.length))), true);
});
