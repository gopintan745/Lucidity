import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WORKER_PROTOCOL_VERSION,
  isJobEnvelope,
  isRunDispatchMessage,
  isRunResultMessage,
  isWorkerEventMessage,
  isWorkerLease,
  runDispatchJobId,
} from '../dist/index.js';

const taskId = '00000000-0000-0000-0000-000000000021';
const runId = '00000000-0000-0000-0000-000000000022';
const workspaceId = '00000000-0000-0000-0000-000000000023';
const leaseId = '00000000-0000-0000-0000-000000000024';
const workerId = '00000000-0000-0000-0000-000000000025';
const timestamp = '2026-12-06T12:00:00.000Z';

const job = {
  protocolVersion: WORKER_PROTOCOL_VERSION,
  taskId,
  runId,
  workspaceId,
  agentVersion: 'agent-1.0.0',
  userMessage: 'Run the task',
  placement: 'local',
  limits: {
    maxSteps: 5,
    maxToolCalls: 10,
    timeoutMs: 30_000,
    maxRetries: 1,
  },
  resolvedProfile: {
    agent: {
      agent: { id: '00000000-0000-0000-0000-000000000027', version: 'agent-1.0.0' },
      model: { provider: 'test-provider', model: 'test-model' },
      limits: {
        maxSteps: 5,
        maxToolCalls: 10,
        timeoutMs: 30_000,
        maxRetries: 1,
      },
      placement: 'local',
    },
    policy: { version: 'policy-1.0.0', rules: {} },
  },
  attempt: 1,
  leaseId,
  leaseExpiresAt: timestamp,
  fencingToken: 7,
  policyVersion: 'policy-1.0.0',
  policySnapshot: { version: 'policy-1.0.0', rules: {} },
  capabilityScope: ['documents.read'],
  artifactRefs: ['artifact:input-1'],
  deadline: timestamp,
};

const lease = {
  leaseId,
  runId,
  workerId,
  expiresAt: timestamp,
  fencingToken: 7,
};
const dispatch = {
  jobId: `run-${runId}-g1`,
  runId,
  workspaceId,
  attempt: 1,
  dispatchGeneration: 1,
  leaseRequestId: leaseId,
  schemaVersion: 1,
};

const runEvent = {
  protocolVersion: WORKER_PROTOCOL_VERSION,
  taskId,
  runId,
  stepId: '00000000-0000-0000-0000-000000000026',
  leaseId,
  fencingToken: 7,
  sequence: 3,
  type: 'step.completed',
  data: { outputRef: 'artifact:output-1' },
};

const result = {
  protocolVersion: WORKER_PROTOCOL_VERSION,
  taskId,
  runId,
  leaseId,
  fencingToken: 7,
  sequence: 4,
  status: 'succeeded',
  artifactRefs: ['artifact:output-1'],
  output: { summary: 'done' },
};

test('worker fixtures require protocol version, lease, and fencing metadata', () => {
  assert.equal(isJobEnvelope(job), true);
  assert.equal(isWorkerLease(lease), true);
  assert.equal(isRunDispatchMessage(dispatch), true);
  assert.equal(runDispatchJobId(runId, 1), dispatch.jobId);
  assert.equal(isWorkerEventMessage(runEvent), true);
  assert.equal(isRunResultMessage(result), true);
});

test('worker messages reject unsupported protocol and invalid fencing metadata', () => {
  assert.equal(isJobEnvelope({ ...job, protocolVersion: 2 }), false);
  assert.equal(isWorkerLease({ ...lease, fencingToken: 0 }), false);
  assert.equal(isRunDispatchMessage({ ...dispatch, dispatchGeneration: 0 }), false);
  assert.equal(isRunDispatchMessage({ ...dispatch, schemaVersion: 2 }), false);
  assert.throws(() => runDispatchJobId(runId, 0), RangeError);
  assert.equal(isWorkerEventMessage({ ...runEvent, leaseId: 'not-a-uuid' }), false);
  assert.equal(isRunResultMessage({ ...result, sequence: 0 }), false);
  assert.equal(isRunResultMessage({ ...result, status: 'running' }), false);
});
