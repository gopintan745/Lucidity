import type { UUID, UtcTimestamp } from '../ids/index.js';
import { isUuid, isUtcTimestamp } from '../ids/index.js';
import type { JsonValue } from '../run/index.js';

export type EventType =
  | 'task.created'
  | 'run.queued'
  | 'run.started'
  | 'run.paused'
  | 'run.resumed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled'
  | 'step.started'
  | 'step.completed'
  | 'step.failed'
  | 'tool.requested'
  | 'tool.completed'
  | 'approval.requested'
  | 'approval.decided'
  | 'artifact.created'
  | 'worker.registered'
  | 'worker.heartbeat';

export interface EventAggregate {
  readonly type: string;
  readonly id: UUID;
  readonly sequence: number;
}

export interface EventEnvelope<T extends JsonValue = JsonValue> {
  readonly id: UUID;
  readonly type: EventType;
  readonly schemaVersion: number;
  readonly aggregate: EventAggregate;
  readonly occurredAt: UtcTimestamp;
  readonly tenantId: UUID;
  readonly traceId: string;
  readonly data: T;
}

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
    return value.every(isJsonValue);
  }

  if (typeof value === 'object') {
    return Object.values(value).every(isJsonValue);
  }

  return false;
}

export function isEventEnvelope(value: unknown): value is EventEnvelope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const envelope = value as Record<string, unknown>;
  const aggregate = envelope.aggregate;

  if (typeof aggregate !== 'object' || aggregate === null) {
    return false;
  }

  const aggregateValue = aggregate as Record<string, unknown>;

  return (
    isUuid(envelope.id) &&
    typeof envelope.type === 'string' &&
    envelope.type.length > 0 &&
    typeof envelope.schemaVersion === 'number' &&
    Number.isInteger(envelope.schemaVersion) &&
    envelope.schemaVersion >= 1 &&
    typeof aggregateValue.type === 'string' &&
    aggregateValue.type.length > 0 &&
    isUuid(aggregateValue.id) &&
    typeof aggregateValue.sequence === 'number' &&
    Number.isInteger(aggregateValue.sequence) &&
    aggregateValue.sequence >= 1 &&
    isUtcTimestamp(envelope.occurredAt) &&
    isUuid(envelope.tenantId) &&
    typeof envelope.traceId === 'string' &&
    envelope.traceId.length > 0 &&
    isJsonValue(envelope.data)
  );
}

export function serializeEvent<T extends JsonValue>(event: EventEnvelope<T>): string {
  if (!isEventEnvelope(event)) {
    throw new TypeError('Invalid event envelope');
  }

  return JSON.stringify(event);
}

export function deserializeEvent<T extends JsonValue>(serialized: string): EventEnvelope<T> {
  let value: unknown;

  try {
    value = JSON.parse(serialized);
  } catch {
    throw new TypeError('Invalid serialized event JSON');
  }

  if (!isEventEnvelope(value)) {
    throw new TypeError('Invalid event envelope');
  }

  return value as EventEnvelope<T>;
}
