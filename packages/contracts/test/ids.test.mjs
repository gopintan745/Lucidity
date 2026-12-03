import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isUuid,
  isUtcTimestamp,
  nowUtcTimestamp,
  parseUuid,
  parseUtcTimestamp,
  toUtcTimestamp,
} from '../dist/index.js';

test('UUID helpers accept canonical UUIDs and normalize parsed values', () => {
  assert.equal(isUuid('00000000-0000-0000-0000-000000000000'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(
    parseUuid('550E8400-E29B-41D4-A716-446655440000'),
    '550e8400-e29b-41d4-a716-446655440000',
  );
});

test('UTC timestamp helpers accept UTC RFC 3339 values only', () => {
  assert.equal(isUtcTimestamp('2026-12-03T12:34:56Z'), true);
  assert.equal(isUtcTimestamp('2026-12-03T12:34:56.789Z'), true);
  assert.equal(isUtcTimestamp('2026-02-30T12:34:56Z'), false);
  assert.equal(isUtcTimestamp('2026-12-03T12:34:56+00:00'), false);
  assert.equal(parseUtcTimestamp('2026-12-03T12:34:56Z'), '2026-12-03T12:34:56Z');
  assert.equal(toUtcTimestamp(new Date('2026-12-03T12:34:56.789Z')), '2026-12-03T12:34:56.789Z');
  assert.match(nowUtcTimestamp(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test('timestamp conversion rejects invalid dates', () => {
  assert.throws(() => toUtcTimestamp(new Date(Number.NaN)), RangeError);
  assert.throws(() => parseUtcTimestamp('not-a-timestamp'), TypeError);
});
