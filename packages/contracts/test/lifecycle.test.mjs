import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canTransitionRun,
  canTransitionTask,
  transitionRunStatus,
  transitionTaskStatus,
} from '../dist/index.js';

test('task lifecycle accepts only documented transitions', () => {
  assert.equal(canTransitionTask('queued', 'active'), true);
  assert.equal(canTransitionTask('active', 'waiting_approval'), true);
  assert.equal(canTransitionTask('waiting_approval', 'active'), true);
  assert.equal(canTransitionTask('active', 'succeeded'), true);
  assert.equal(canTransitionTask('succeeded', 'active'), false);
  assert.equal(transitionTaskStatus('active', 'failed'), 'failed');
});

test('run lifecycle accepts only documented transitions', () => {
  assert.equal(canTransitionRun('queued', 'provisioning'), true);
  assert.equal(canTransitionRun('provisioning', 'running'), true);
  assert.equal(canTransitionRun('running', 'waiting_approval'), true);
  assert.equal(canTransitionRun('waiting_approval', 'running'), true);
  assert.equal(canTransitionRun('running', 'paused'), true);
  assert.equal(canTransitionRun('paused', 'running'), true);
  assert.equal(canTransitionRun('running', 'expired'), true);
  assert.equal(canTransitionRun('expired', 'running'), false);
});

test('transition functions reject invalid edges and preserve stable errors', () => {
  assert.throws(
    () => transitionTaskStatus('queued', 'succeeded'),
    new Error('Invalid task status transition: queued -> succeeded'),
  );
  assert.throws(
    () => transitionRunStatus('running', 'queued'),
    new Error('Invalid run status transition: running -> queued'),
  );
});
