import assert from 'node:assert/strict';
import test from 'node:test';

import { deserializeEvent, isEventEnvelope, serializeEvent } from '../dist/index.js';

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
