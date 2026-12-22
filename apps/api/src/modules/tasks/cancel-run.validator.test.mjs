import assert from 'node:assert/strict';
import test from 'node:test';

import { validateCancelRunInput } from '../../../dist/modules/tasks/cancel-run.validator.js';

test('cancel-run validator accepts an empty request and an optional reason', () => {
  assert.deepEqual(validateCancelRunInput(undefined), { ok: true, value: {} });
  assert.deepEqual(validateCancelRunInput({}), { ok: true, value: {} });
  assert.deepEqual(validateCancelRunInput({ reason: 'User requested cancellation' }), {
    ok: true,
    value: { reason: 'User requested cancellation' },
  });
});

test('cancel-run validator rejects non-object bodies and invalid reasons', () => {
  const nonObject = validateCancelRunInput(null);
  assert.equal(nonObject.ok, false);
  if (!nonObject.ok) assert.equal(nonObject.problem.code, 'VALIDATION_CANCEL_REQUEST_INVALID');

  const invalidReason = validateCancelRunInput({ reason: 42 });
  assert.equal(invalidReason.ok, false);
  if (!invalidReason.ok) {
    assert.equal(invalidReason.problem.code, 'VALIDATION_CANCEL_REASON_INVALID');
  }
});

test('cancel-run validator rejects unsupported properties', () => {
  const validation = validateCancelRunInput({ reason: 'stop', workspaceId: 'other-scope' });
  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.equal(validation.problem.code, 'VALIDATION_CANCEL_REQUEST_INVALID');
    assert.equal(validation.problem.field, 'workspaceId');
  }
});

test('cancel-run validator enforces the shared event string byte limit', () => {
  const maxBytesReason = 'é'.repeat(16 * 1024);
  assert.equal(validateCancelRunInput({ reason: maxBytesReason }).ok, true);

  const tooLargeReason = `${maxBytesReason}é`;
  const validation = validateCancelRunInput({ reason: tooLargeReason });
  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.equal(validation.problem.code, 'VALIDATION_CANCEL_REASON_TOO_LARGE');
  }
});
