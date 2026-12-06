import type { UUID, UtcTimestamp } from '../ids/index.js';
import { isUuid, isUtcTimestamp } from '../ids/index.js';
import type { JsonValue } from '../run/index.js';

export const RUNTIME_EVENT_MAX_BYTES = 65_536;

export const EVENT_JSON_LIMITS = Object.freeze({
  maxDepth: 12,
  maxStringBytes: 32 * 1024,
  maxKeyBytes: 1024,
  maxArrayLength: 1_000,
  maxObjectKeys: 100,
  maxNodes: 20_000,
});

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
  const seen = new Set<object>();
  let nodes = 0;

  function visit(current: unknown, depth: number): current is JsonValue {
    nodes += 1;

    if (nodes > EVENT_JSON_LIMITS.maxNodes || depth > EVENT_JSON_LIMITS.maxDepth) {
      return false;
    }

    if (current === null || typeof current === 'boolean') {
      return true;
    }

    if (typeof current === 'number') {
      return Number.isFinite(current);
    }

    if (typeof current === 'string') {
      return new TextEncoder().encode(current).byteLength <= EVENT_JSON_LIMITS.maxStringBytes;
    }

    if (typeof current !== 'object' || seen.has(current)) {
      return false;
    }

    seen.add(current);

    if (Array.isArray(current)) {
      if (
        Object.getPrototypeOf(current) !== Array.prototype ||
        Reflect.ownKeys(current).some((key) => key !== 'length' && typeof key !== 'string') ||
        Object.keys(current).length !== current.length ||
        current.length > EVENT_JSON_LIMITS.maxArrayLength
      ) {
        return false;
      }

      for (let index = 0; index < current.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index));

        if (!descriptor || !('value' in descriptor) || !visit(descriptor.value, depth + 1)) {
          return false;
        }
      }

      return true;
    }

    if (
      Object.getPrototypeOf(current) !== Object.prototype &&
      Object.getPrototypeOf(current) !== null
    ) {
      return false;
    }

    const keys = Reflect.ownKeys(current);

    if (
      keys.length > EVENT_JSON_LIMITS.maxObjectKeys ||
      keys.some((key) => typeof key !== 'string')
    ) {
      return false;
    }

    for (const key of keys) {
      if (typeof key !== 'string') {
        return false;
      }

      if (new TextEncoder().encode(key).byteLength > EVENT_JSON_LIMITS.maxKeyBytes) {
        return false;
      }

      const descriptor = Object.getOwnPropertyDescriptor(current, key);

      if (!descriptor || !('value' in descriptor) || !visit(descriptor.value, depth + 1)) {
        return false;
      }
    }

    return true;
  }

  return visit(value, 0);
}

function serializedByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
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

  const serialized = JSON.stringify(event);

  if (serializedByteLength(serialized) > RUNTIME_EVENT_MAX_BYTES) {
    throw new RangeError(
      `PAYLOAD_TOO_LARGE: runtime event exceeds ${RUNTIME_EVENT_MAX_BYTES} UTF-8 bytes`,
    );
  }

  return serialized;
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
