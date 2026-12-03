import assert from 'node:assert/strict';
import test from 'node:test';

import { isUuid, isUtcTimestamp } from '../dist/index.js';

const taskId = '00000000-0000-0000-0000-000000000001';
const workspaceId = '00000000-0000-0000-0000-000000000002';
const agentId = '00000000-0000-0000-0000-000000000003';
const runId = '00000000-0000-0000-0000-000000000004';

const createTaskInput = {
  projectId: '00000000-0000-0000-0000-000000000005',
  agent: { id: agentId, version: 'agent-1.0.0' },
  objective: 'Summarize the supplied documents',
  placement: 'local',
  inputArtifactIds: [taskId],
  idempotencyKey: 'create-task-001',
  metadata: { source: 'contract-fixture' },
};

const runInput = {
  taskId,
  runId,
  workspaceId,
  agentVersion: 'agent-1.0.0',
  userMessage: 'Summarize the supplied documents',
  placement: 'local',
  limits: {
    maxSteps: 10,
    maxToolCalls: 20,
    maxTokens: 4096,
    timeoutMs: 120000,
    maxRetries: 2,
  },
  resolvedProfile: {
    agent: {
      agent: { id: agentId, version: 'agent-1.0.0' },
      model: { provider: 'test-provider', model: 'test-model', responseFormat: 'text' },
      limits: {
        maxSteps: 10,
        maxToolCalls: 20,
        maxTokens: 4096,
        timeoutMs: 120000,
        maxRetries: 2,
      },
      placement: 'local',
    },
    policy: {
      version: 'policy-1.0.0',
      rules: { allowedCapabilities: ['documents.read'] },
    },
  },
};

test('create-task fixture contains branded IDs and required input fields', () => {
  assert.equal(isUuid(createTaskInput.projectId), true);
  assert.equal(isUuid(createTaskInput.agent.id), true);
  assert.equal(createTaskInput.objective.length > 0, true);
  assert.equal(createTaskInput.idempotencyKey.length > 0, true);
});

test('run-input fixture contains IDs, bounded limits, and versioned snapshots', () => {
  assert.equal(isUuid(runInput.taskId), true);
  assert.equal(isUuid(runInput.runId), true);
  assert.equal(isUuid(runInput.workspaceId), true);
  assert.equal(runInput.limits.maxSteps > 0, true);
  assert.equal(runInput.limits.maxToolCalls > 0, true);
  assert.equal(runInput.limits.timeoutMs > 0, true);
  assert.equal(runInput.limits.maxRetries >= 0, true);
  assert.equal(runInput.resolvedProfile.agent.agent.version, runInput.agentVersion);
  assert.equal(runInput.resolvedProfile.policy.version, 'policy-1.0.0');
});

test('resolved snapshot fixture uses UTC timestamps when timestamps are added', () => {
  const snapshotCreatedAt = '2026-12-03T12:00:00.000Z';

  assert.equal(isUtcTimestamp(snapshotCreatedAt), true);
});
