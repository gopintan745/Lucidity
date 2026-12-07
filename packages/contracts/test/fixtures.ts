import type {
  ApprovalRequest,
  CreateTaskInput,
  EventEnvelope,
  JobEnvelope,
  ToolDescriptor,
} from '../src/index.js';
import { parseUuid, parseUtcTimestamp } from '../src/index.js';

const uuid = (value: string) => parseUuid(value);
const timestamp = (value: string) => parseUtcTimestamp(value);

export const taskFixture = {
  projectId: uuid('00000000-0000-0000-0000-000000000101'),
  agent: {
    id: uuid('00000000-0000-0000-0000-000000000102'),
    version: 'agent-1.0.0',
  },
  objective: 'Summarize the supplied documents',
  placement: 'local',
  inputArtifactIds: [uuid('00000000-0000-0000-0000-000000000103')],
  idempotencyKey: 'task-fixture-001',
  metadata: { source: 'fixture' },
} satisfies CreateTaskInput;

export const eventFixture = {
  id: uuid('00000000-0000-0000-0000-000000000111'),
  type: 'run.started',
  schemaVersion: 1,
  aggregate: {
    type: 'run',
    id: uuid('00000000-0000-0000-0000-000000000112'),
    sequence: 1,
  },
  occurredAt: timestamp('2026-12-07T12:00:00.000Z'),
  tenantId: uuid('00000000-0000-0000-0000-000000000113'),
  traceId: 'trace-fixture-001',
  data: { placement: 'local' },
} satisfies EventEnvelope;

export const toolFixture = {
  id: 'documents.summarize',
  name: 'Document summarizer',
  version: '1.0.0',
  description: 'Summarizes a bounded document reference.',
  inputSchema: { type: 'object', required: ['artifactId'] },
  outputSchema: { type: 'object', required: ['summary'] },
  requiredCapabilities: ['documents.read'],
  placement: 'local',
  risk: 'low',
  timeoutMs: 30_000,
  idempotent: true,
} satisfies ToolDescriptor;

export const workerFixture = {
  protocolVersion: 1,
  taskId: uuid('00000000-0000-0000-0000-000000000121'),
  runId: uuid('00000000-0000-0000-0000-000000000122'),
  workspaceId: uuid('00000000-0000-0000-0000-000000000123'),
  agentVersion: 'agent-1.0.0',
  userMessage: 'Run the task',
  placement: 'local',
  limits: { maxSteps: 5, maxToolCalls: 10, timeoutMs: 30_000, maxRetries: 1 },
  resolvedProfile: {
    agent: {
      agent: { id: uuid('00000000-0000-0000-0000-000000000127'), version: 'agent-1.0.0' },
      model: { provider: 'test-provider', model: 'test-model' },
      limits: { maxSteps: 5, maxToolCalls: 10, timeoutMs: 30_000, maxRetries: 1 },
      placement: 'local',
    },
    policy: { version: 'policy-1.0.0', rules: {} },
  },
  attempt: 1,
  leaseId: uuid('00000000-0000-0000-0000-000000000124'),
  leaseExpiresAt: timestamp('2026-12-07T12:30:00.000Z'),
  fencingToken: 7,
  policyVersion: 'policy-1.0.0',
  policySnapshot: { version: 'policy-1.0.0', rules: {} },
  capabilityScope: ['documents.read'],
  artifactRefs: ['artifact:input-1'],
  deadline: timestamp('2026-12-07T13:00:00.000Z'),
} satisfies JobEnvelope;

export const approvalFixture = {
  runId: uuid('00000000-0000-0000-0000-000000000131'),
  stepId: uuid('00000000-0000-0000-0000-000000000132'),
  action: 'workspace.delete',
  summary: 'Delete generated workspace output',
  risk: 'high',
  actionDigest: 'sha256:action-001',
  policyVersion: 'policy-1.0.0',
  expiresAt: timestamp('2026-12-07T13:00:00.000Z'),
} satisfies ApprovalRequest;
