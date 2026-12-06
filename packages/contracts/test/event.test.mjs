import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EVENT_JSON_LIMITS,
  RUNTIME_EVENT_MAX_BYTES,
  deserializeEvent,
  isEventEnvelope,
  serializeEvent,
} from '../dist/index.js';

const event = {
  id: '00000000-0000-0000-0000-000000000010',
  type: 'run.started',
  schemaVersion: 1,
  aggregate: {
    type: 'run',
    id: '00000000-0000-0000-0000-000000000011',
    sequence: 1,
  },
  occurredAt: '2026-12-03T12:00:00.000Z',
  tenantId: '00000000-0000-0000-0000-000000000012',
  traceId: 'trace-001',
  data: { placement: 'local', attempt: 1 },
};

test('event envelope fixture validates and serializes deterministically', () => {
  assert.equal(isEventEnvelope(event), true);
  assert.equal(
    serializeEvent(event),
    '{"id":"00000000-0000-0000-0000-000000000010","type":"run.started","schemaVersion":1,"aggregate":{"type":"run","id":"00000000-0000-0000-0000-000000000011","sequence":1},"occurredAt":"2026-12-03T12:00:00.000Z","tenantId":"00000000-0000-0000-0000-000000000012","traceId":"trace-001","data":{"placement":"local","attempt":1}}',
  );
  assert.deepEqual(deserializeEvent(serializeEvent(event)), event);
});

test('event envelope rejects missing versions, invalid scope, and invalid timestamps', () => {
  assert.equal(isEventEnvelope({ ...event, schemaVersion: 0 }), false);
  assert.equal(isEventEnvelope({ ...event, tenantId: 'not-a-uuid' }), false);
  assert.equal(isEventEnvelope({ ...event, occurredAt: '2026-12-03T12:00:00+00:00' }), false);
  assert.equal(isEventEnvelope({ ...event, data: { callback: () => undefined } }), false);
  assert.throws(() => deserializeEvent('{"id":"broken"}'), /Invalid event envelope/);
  assert.throws(() => deserializeEvent('not-json'), /Invalid serialized event JSON/);
});

test('event serialization counts exact compact UTF-8 bytes', () => {
  const baseEvent = {
    ...event,
    data: { first: '', second: '' },
  };
  const baseBytes = new TextEncoder().encode(JSON.stringify(baseEvent)).byteLength;
  const first = 'a'.repeat(EVENT_JSON_LIMITS.maxStringBytes);
  const secondLength = RUNTIME_EVENT_MAX_BYTES - baseBytes - first.length;
  const exactEvent = {
    ...baseEvent,
    data: { first, second: 'b'.repeat(secondLength) },
  };
  const exactSerialized = serializeEvent(exactEvent);

  assert.equal(new TextEncoder().encode(exactSerialized).byteLength, RUNTIME_EVENT_MAX_BYTES);
  assert.throws(
    () =>
      serializeEvent({
        ...exactEvent,
        data: { ...exactEvent.data, second: `${exactEvent.data.second}b` },
      }),
    /PAYLOAD_TOO_LARGE/,
  );
});

test('event serialization counts Unicode and escaped JSON bytes', () => {
  const unicodeEvent = { ...event, data: { value: '😀'.repeat(100), quote: '"\\\n' } };
  const serialized = serializeEvent(unicodeEvent);

  assert.equal(new TextEncoder().encode(serialized).byteLength > serialized.length, true);
  assert.equal(deserializeEvent(serialized).data.value, unicodeEvent.data.value);
});

test('event data rejects structural limit violations', () => {
  let deepValue = true;

  for (let depth = 0; depth < EVENT_JSON_LIMITS.maxDepth + 1; depth += 1) {
    deepValue = { nested: deepValue };
  }

  assert.equal(isEventEnvelope({ ...event, data: { value: 'a'.repeat(32 * 1024 + 1) } }), false);
  assert.equal(
    isEventEnvelope({ ...event, data: Array.from({ length: 1_001 }, () => true) }),
    false,
  );
  assert.equal(isEventEnvelope({ ...event, data: deepValue }), false);
});
