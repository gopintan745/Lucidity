import type { EventType } from '../event/index.js';
import { isUuid, isUtcTimestamp } from '../ids/index.js';
import type { UUID, UtcTimestamp } from '../ids/index.js';
import type { PolicySnapshot, RunInput, RunStatus, JsonValue } from '../run/index.js';

export const WORKER_PROTOCOL_VERSION = 1 as const;
export type WorkerProtocolVersion = typeof WORKER_PROTOCOL_VERSION;
export const RUN_DISPATCH_QUEUE = 'run-dispatch';
export const RUN_DISPATCH_SCHEMA_VERSION = 1 as const;

export interface JobEnvelope extends RunInput {
  readonly protocolVersion: WorkerProtocolVersion;
  readonly attempt: number;
  readonly leaseId: UUID;
  readonly leaseExpiresAt: UtcTimestamp;
  readonly fencingToken: number;
  readonly policyVersion: string;
  readonly policySnapshot: PolicySnapshot;
  readonly capabilityScope: readonly string[];
  readonly artifactRefs: readonly string[];
  readonly deadline: UtcTimestamp;
  readonly eventCursor?: string;
}

export interface WorkerLease {
  readonly leaseId: UUID;
  readonly runId: UUID;
  readonly workerId: UUID;
  readonly expiresAt: UtcTimestamp;
  readonly fencingToken: number;
}

export interface RunDispatchMessage {
  readonly jobId: string;
  readonly runId: UUID;
  readonly workspaceId: UUID;
  readonly attempt: number;
  readonly dispatchGeneration: number;
  readonly leaseRequestId: UUID;
  readonly schemaVersion: number;
}

export function runDispatchJobId(runId: UUID, dispatchGeneration: number): string {
  if (!isUuid(runId) || !isPositiveInteger(dispatchGeneration)) {
    throw new RangeError('runId and dispatchGeneration must be valid');
  }

  return `run-${runId}-g${dispatchGeneration}`;
}

export interface WorkerEventMessage {
  readonly protocolVersion: WorkerProtocolVersion;
  readonly taskId: UUID;
  readonly runId: UUID;
  readonly stepId?: UUID;
  readonly leaseId: UUID;
  readonly fencingToken: number;
  readonly sequence: number;
  readonly type: EventType;
  readonly data: JsonValue;
}

export type RunResultStatus = Extract<RunStatus, 'succeeded' | 'failed' | 'cancelled' | 'expired'>;

export interface RunResultMessage {
  readonly protocolVersion: WorkerProtocolVersion;
  readonly taskId: UUID;
  readonly runId: UUID;
  readonly leaseId: UUID;
  readonly fencingToken: number;
  readonly sequence: number;
  readonly status: RunResultStatus;
  readonly artifactRefs: readonly string[];
  readonly output?: JsonValue;
  readonly errorCode?: string;
}

export type WorkerMessage = WorkerEventMessage | RunResultMessage;

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'string'
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return Object.keys(value).length === value.length && value.every(isJsonValue);
  }

  return (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.values(value).every(isJsonValue)
  );
}

function isProtocolVersion(value: unknown): value is WorkerProtocolVersion {
  return value === WORKER_PROTOCOL_VERSION;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    Object.keys(value).length === value.length &&
    value.every((item) => typeof item === 'string' && item.length > 0)
  );
}

function isPlacement(value: unknown): boolean {
  return value === 'local' || value === 'cloud' || value === 'hybrid';
}

function isRunLimits(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const limits = value as Record<string, unknown>;

  return (
    isPositiveInteger(limits.maxSteps) &&
    isPositiveInteger(limits.maxToolCalls) &&
    isPositiveInteger(limits.timeoutMs) &&
    isNonNegativeInteger(limits.maxRetries) &&
    (limits.maxTokens === undefined || isPositiveInteger(limits.maxTokens))
  );
}

function isResolvedProfile(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const profile = value as Record<string, unknown>;
  const agent = profile.agent;
  const policy = profile.policy;

  if (
    typeof agent !== 'object' ||
    agent === null ||
    typeof policy !== 'object' ||
    policy === null
  ) {
    return false;
  }

  const resolvedAgent = agent as Record<string, unknown>;
  const agentReference = resolvedAgent.agent;
  const model = resolvedAgent.model;
  const policySnapshot = policy as Record<string, unknown>;

  if (
    typeof agentReference !== 'object' ||
    agentReference === null ||
    typeof model !== 'object' ||
    model === null
  ) {
    return false;
  }

  const agentReferenceRecord = agentReference as Record<string, unknown>;
  const modelRecord = model as Record<string, unknown>;

  return (
    isUuid(agentReferenceRecord.id) &&
    typeof agentReferenceRecord.version === 'string' &&
    agentReferenceRecord.version.length > 0 &&
    typeof modelRecord.provider === 'string' &&
    typeof modelRecord.model === 'string' &&
    isRunLimits(resolvedAgent.limits) &&
    isPlacement(resolvedAgent.placement) &&
    typeof policySnapshot.version === 'string' &&
    policySnapshot.version.length > 0 &&
    typeof policySnapshot.rules === 'object' &&
    policySnapshot.rules !== null
  );
}

export function isJobEnvelope(value: unknown): value is JobEnvelope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const envelope = value as Record<string, unknown>;

  return (
    isProtocolVersion(envelope.protocolVersion) &&
    isUuid(envelope.taskId) &&
    isUuid(envelope.runId) &&
    isUuid(envelope.workspaceId) &&
    typeof envelope.agentVersion === 'string' &&
    envelope.agentVersion.length > 0 &&
    typeof envelope.userMessage === 'string' &&
    isPlacement(envelope.placement) &&
    isRunLimits(envelope.limits) &&
    isResolvedProfile(envelope.resolvedProfile) &&
    isPositiveInteger(envelope.attempt) &&
    isUuid(envelope.leaseId) &&
    isUtcTimestamp(envelope.leaseExpiresAt) &&
    isPositiveInteger(envelope.fencingToken) &&
    typeof envelope.policyVersion === 'string' &&
    envelope.policyVersion.length > 0 &&
    typeof envelope.policySnapshot === 'object' &&
    envelope.policySnapshot !== null &&
    isStringArray(envelope.capabilityScope) &&
    isStringArray(envelope.artifactRefs) &&
    isUtcTimestamp(envelope.deadline) &&
    (envelope.eventCursor === undefined || typeof envelope.eventCursor === 'string')
  );
}

export function isWorkerLease(value: unknown): value is WorkerLease {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const lease = value as Record<string, unknown>;

  return (
    isUuid(lease.leaseId) &&
    isUuid(lease.runId) &&
    isUuid(lease.workerId) &&
    isUtcTimestamp(lease.expiresAt) &&
    isPositiveInteger(lease.fencingToken)
  );
}

export function isRunDispatchMessage(value: unknown): value is RunDispatchMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const message = value as Record<string, unknown>;

  return (
    typeof message.jobId === 'string' &&
    message.jobId.length > 0 &&
    isUuid(message.runId) &&
    isUuid(message.workspaceId) &&
    isPositiveInteger(message.attempt) &&
    isPositiveInteger(message.dispatchGeneration) &&
    isUuid(message.leaseRequestId) &&
    message.schemaVersion === RUN_DISPATCH_SCHEMA_VERSION
  );
}

export function isWorkerEventMessage(value: unknown): value is WorkerEventMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const message = value as Record<string, unknown>;

  return (
    isProtocolVersion(message.protocolVersion) &&
    isUuid(message.taskId) &&
    isUuid(message.runId) &&
    (message.stepId === undefined || isUuid(message.stepId)) &&
    isUuid(message.leaseId) &&
    isPositiveInteger(message.fencingToken) &&
    isPositiveInteger(message.sequence) &&
    typeof message.type === 'string' &&
    message.type.length > 0 &&
    isJsonValue(message.data)
  );
}

export function isRunResultMessage(value: unknown): value is RunResultMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const message = value as Record<string, unknown>;

  return (
    isProtocolVersion(message.protocolVersion) &&
    isUuid(message.taskId) &&
    isUuid(message.runId) &&
    isUuid(message.leaseId) &&
    isPositiveInteger(message.fencingToken) &&
    isPositiveInteger(message.sequence) &&
    (message.status === 'succeeded' ||
      message.status === 'failed' ||
      message.status === 'cancelled' ||
      message.status === 'expired') &&
    isStringArray(message.artifactRefs) &&
    (message.output === undefined || isJsonValue(message.output)) &&
    (message.errorCode === undefined ||
      (typeof message.errorCode === 'string' && message.errorCode.length > 0))
  );
}
