import assert from 'node:assert/strict';
import test from 'node:test';

import { ApprovalDecisionError, decideApproval } from '../dist/index.js';

const approval = {
  id: '00000000-0000-0000-0000-000000000031',
  runId: '00000000-0000-0000-0000-000000000032',
  action: 'workspace.delete',
  summary: 'Delete generated workspace output',
  risk: 'high',
  actionDigest: 'sha256:action-001',
  policyVersion: 'policy-1.0.0',
  status: 'pending',
  expiresAt: '2026-12-06T13:00:00.000Z',
  rowVersion: 4,
};

const actor = {
  subjectId: '00000000-0000-0000-0000-000000000033',
  tenantId: '00000000-0000-0000-0000-000000000034',
  roles: ['owner'],
  requestId: 'request-001',
};

const decision = {
  approvalId: approval.id,
  decision: 'approved',
  actionDigest: approval.actionDigest,
  actor,
  ifMatch: '4',
  comment: 'Approved for cleanup',
};

test('approval decision binds the audit record to the original action digest', () => {
  const result = decideApproval(
    approval,
    decision,
    '2026-12-06T12:30:00.000Z',
    '00000000-0000-0000-0000-000000000035',
  );

  assert.equal(result.approval.status, 'approved');
  assert.equal(result.approval.rowVersion, 5);
  assert.equal(result.approval.decidedBy, actor.subjectId);
  assert.equal(result.audit.actionDigest, approval.actionDigest);
  assert.equal(result.audit.policyVersion, approval.policyVersion);
  assert.equal(result.audit.actor.subjectId, actor.subjectId);
});

test('approval rejects a changed action before it can be approved', () => {
  assert.throws(
    () =>
      decideApproval(
        approval,
        { ...decision, actionDigest: 'sha256:changed-action' },
        '2026-12-06T12:30:00.000Z',
        '00000000-0000-0000-0000-000000000035',
      ),
    (error) =>
      error instanceof ApprovalDecisionError && error.code === 'APPROVAL_ACTION_DIGEST_MISMATCH',
  );
});

test('approval rejects stale, expired, and already-decided requests', () => {
  assert.throws(
    () =>
      decideApproval(
        approval,
        { ...decision, ifMatch: '3' },
        '2026-12-06T12:30:00.000Z',
        '00000000-0000-0000-0000-000000000035',
      ),
    /APPROVAL_VERSION_CONFLICT/,
  );
  assert.throws(
    () =>
      decideApproval(
        approval,
        decision,
        '2026-12-06T13:00:00.000Z',
        '00000000-0000-0000-0000-000000000035',
      ),
    /APPROVAL_EXPIRED/,
  );
  assert.throws(
    () =>
      decideApproval(
        { ...approval, status: 'approved' },
        decision,
        '2026-12-06T12:30:00.000Z',
        '00000000-0000-0000-0000-000000000035',
      ),
    /APPROVAL_NOT_PENDING/,
  );
});
