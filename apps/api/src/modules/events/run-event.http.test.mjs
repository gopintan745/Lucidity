import assert from 'node:assert/strict';
import test from 'node:test';

import { selectRunEventCursor } from '../../../dist/modules/events/run-event.http.js';

const firstEventId = '00000000-0000-4000-8000-000000000001';
const secondEventId = '00000000-0000-4000-8000-000000000002';

test('event cursor accepts a query cursor and lets Last-Event-ID take precedence', () => {
  assert.deepEqual(selectRunEventCursor(undefined, firstEventId), {
    ok: true,
    cursorId: firstEventId,
  });
  assert.deepEqual(selectRunEventCursor(firstEventId, secondEventId), {
    ok: true,
    cursorId: firstEventId,
  });
});

test('event cursor rejects malformed or duplicated cursor values', () => {
  const malformed = selectRunEventCursor(undefined, 'not-an-event-id');
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.equal(malformed.problem.status, 400);
    assert.equal(malformed.problem.code, 'VALIDATION_EVENT_CURSOR_INVALID');
    assert.equal(malformed.problem.field, 'after');
  }

  const duplicated = selectRunEventCursor(undefined, [firstEventId, secondEventId]);
  assert.equal(duplicated.ok, false);
  if (!duplicated.ok) {
    assert.equal(duplicated.problem.code, 'VALIDATION_EVENT_CURSOR_INVALID');
  }
});

test('event cursor treats an empty header as absent and falls back to after', () => {
  assert.deepEqual(selectRunEventCursor('', secondEventId), {
    ok: true,
    cursorId: secondEventId,
  });
  assert.deepEqual(selectRunEventCursor(undefined, undefined), { ok: true });
});
