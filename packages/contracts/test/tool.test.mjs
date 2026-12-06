import assert from 'node:assert/strict';
import test from 'node:test';

import { isToolDescriptor } from '../dist/index.js';

const descriptor = {
  id: 'documents.summarize',
  name: 'Document summarizer',
  version: '1.2.0',
  description: 'Summarizes a bounded document reference.',
  inputSchema: {
    type: 'object',
    properties: { artifactId: { type: 'string' } },
    required: ['artifactId'],
  },
  outputSchema: {
    type: 'object',
    properties: { summary: { type: 'string' } },
    required: ['summary'],
  },
  requiredCapabilities: ['documents.read'],
  placement: 'local',
  risk: 'low',
  timeoutMs: 30_000,
  idempotent: true,
};

test('tool descriptor fixture contains stable versioned registry metadata', () => {
  assert.equal(isToolDescriptor(descriptor), true);
  assert.equal(descriptor.version, '1.2.0');
  assert.equal(descriptor.requiredCapabilities.includes('documents.read'), true);
  assert.equal(descriptor.timeoutMs, 30_000);
  assert.equal(descriptor.idempotent, true);
});

test('tool descriptor rejects incomplete or unsafe registry metadata', () => {
  assert.equal(isToolDescriptor({ ...descriptor, version: '' }), false);
  assert.equal(isToolDescriptor({ ...descriptor, inputSchema: undefined }), false);
  assert.equal(isToolDescriptor({ ...descriptor, requiredCapabilities: [''] }), false);
  assert.equal(isToolDescriptor({ ...descriptor, risk: 'critical' }), false);
  assert.equal(isToolDescriptor({ ...descriptor, timeoutMs: 0 }), false);
  assert.equal(isToolDescriptor({ ...descriptor, timeoutMs: 1.5 }), false);
  assert.equal(isToolDescriptor({ ...descriptor, idempotent: false }), true);
});
