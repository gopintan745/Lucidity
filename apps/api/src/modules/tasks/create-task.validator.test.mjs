import assert from 'node:assert/strict';
import test from 'node:test';

import { validateCreateTaskInput } from '../../../dist/modules/tasks/create-task.validator.js';

const workspaceId = '00000000-0000-4000-8000-000000000001';
const projectId = '00000000-0000-4000-8000-000000000002';
const agentId = '00000000-0000-4000-8000-000000000003';

function validInput(overrides = {}) {
  return {
    workspaceId,
    projectId,
    agent: { id: agentId, version: 'agent-1.0.0' },
    objective: 'Summarize the supplied documents',
    placement: 'local',
    limits: {
      maxSteps: 20,
      maxToolCalls: 10,
      maxTokens: 50_000,
      timeoutMs: 300_000,
      maxRetries: 2,
    },
    inputArtifactIds: ['00000000-0000-4000-8000-000000000004'],
    idempotencyKey: 'create-task-001',
    metadata: { source: 'contract-fixture' },
    ...overrides,
  };
}

test('create-task validator accepts a complete valid request', () => {
  const result = validateCreateTaskInput(validInput());

  assert.equal(result.ok, true);
  assert.equal(result.value.workspaceId, workspaceId);
  assert.deepEqual(result.value.limits, {
    maxSteps: 20,
    maxToolCalls: 10,
    maxTokens: 50_000,
    timeoutMs: 300_000,
    maxRetries: 2,
  });
});

test('create-task validator rejects invalid workspace scope', () => {
  const result = validateCreateTaskInput(validInput({ workspaceId: 'workspace-1' }));

  assert.equal(result.ok, false);
  assert.equal(result.problem.status, 400);
  assert.equal(result.problem.code, 'VALIDATION_SCOPE_INVALID');
  assert.equal(result.problem.field, 'workspaceId');
});

test('create-task validator rejects invalid placement', () => {
  const result = validateCreateTaskInput(validInput({ placement: 'local_only' }));

  assert.equal(result.ok, false);
  assert.equal(result.problem.status, 400);
  assert.equal(result.problem.code, 'VALIDATION_PLACEMENT_INVALID');
  assert.equal(result.problem.field, 'placement');
});

test('create-task validator rejects malformed run budgets', () => {
  const result = validateCreateTaskInput(
    validInput({
      limits: {
        maxSteps: 0,
        maxToolCalls: 10,
        timeoutMs: 300_000,
        maxRetries: 2,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.equal(result.problem.status, 400);
  assert.equal(result.problem.code, 'VALIDATION_BUDGET_INVALID');
  assert.equal(result.problem.field, 'limits');
});

test('create-task validator rejects unsupported profile fields and invalid agent versions', () => {
  const profileResult = validateCreateTaskInput(
    validInput({ agent: { id: agentId, version: ' ', instructions: 'not allowed' } }),
  );
  assert.equal(profileResult.ok, false);
  assert.equal(profileResult.problem.code, 'VALIDATION_PROFILE_INVALID');

  const fieldResult = validateCreateTaskInput(
    validInput({ agent: { id: agentId, version: 'agent-1', instructions: 'not allowed' } }),
  );
  assert.equal(fieldResult.ok, false);
  assert.equal(fieldResult.problem.code, 'VALIDATION_PROFILE_INVALID');
});

test('create-task validator rejects malformed scope, artifacts, objective and idempotency key', () => {
  const cases = [
    [validInput({ projectId: 'project-1' }), 'VALIDATION_SCOPE_INVALID'],
    [validInput({ objective: ' ' }), 'VALIDATION_SCHEMA_INVALID'],
    [validInput({ objective: 'x'.repeat(32_769) }), 'VALIDATION_SCHEMA_INVALID'],
    [validInput({ inputArtifactIds: ['artifact-1'] }), 'VALIDATION_SCHEMA_INVALID'],
    [validInput({ idempotencyKey: '' }), 'VALIDATION_SCHEMA_INVALID'],
  ];

  for (const [input, code] of cases) {
    const result = validateCreateTaskInput(input);
    assert.equal(result.ok, false);
    assert.equal(result.problem.status, 400);
    assert.equal(result.problem.code, code);
  }
});
