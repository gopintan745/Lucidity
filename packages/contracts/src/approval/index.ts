import { isUuid, isUtcTimestamp } from '../ids/index.js';
import type { UUID, UtcTimestamp } from '../ids/index.js';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
export type ApprovalDecision = 'approved' | 'rejected';
export type ApprovalRisk = 'low' | 'medium' | 'high';

export interface ActorContext {
  readonly subjectId: UUID;
  readonly tenantId: UUID;
  readonly roles: readonly string[];
  readonly requestId: string;
}

export interface ApprovalRequest {
  readonly runId: UUID;
  readonly stepId?: UUID;
  readonly action: string;
  readonly summary: string;
  readonly risk: ApprovalRisk;
  readonly actionDigest: string;
  readonly policyVersion: string;
  readonly expiresAt: UtcTimestamp;
}

export interface Approval {
  readonly id: UUID;
  readonly runId: UUID;
  readonly stepId?: UUID;
  readonly action: string;
  readonly summary: string;
  readonly risk: ApprovalRisk;
  readonly actionDigest: string;
  readonly policyVersion: string;
  readonly status: ApprovalStatus;
  readonly expiresAt: UtcTimestamp;
  readonly rowVersion: number;
  readonly decidedBy?: UUID;
  readonly decidedAt?: UtcTimestamp;
  readonly decisionComment?: string;
}

export interface ApprovalDecisionRequest {
  readonly approvalId: UUID;
  readonly decision: ApprovalDecision;
  readonly actionDigest: string;
  readonly actor: ActorContext;
  readonly ifMatch: string;
  readonly comment?: string;
}

export interface ApprovalAuditRecord {
  readonly id: UUID;
  readonly approvalId: UUID;
  readonly runId: UUID;
  readonly actionDigest: string;
  readonly policyVersion: string;
  readonly decision: ApprovalDecision;
  readonly actor: ActorContext;
  readonly decidedAt: UtcTimestamp;
  readonly comment?: string;
}

export interface ApprovalDecisionResult {
  readonly approval: Approval;
  readonly audit: ApprovalAuditRecord;
}

export class ApprovalDecisionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ApprovalDecisionError';
  }
}

export function decideApproval(
  approval: Approval,
  input: ApprovalDecisionRequest,
  decidedAt: UtcTimestamp,
  auditId: UUID,
): ApprovalDecisionResult {
  if (approval.id !== input.approvalId) {
    throw new ApprovalDecisionError('APPROVAL_ID_MISMATCH');
  }

  if (approval.actionDigest !== input.actionDigest) {
    throw new ApprovalDecisionError('APPROVAL_ACTION_DIGEST_MISMATCH');
  }

  if (input.ifMatch !== String(approval.rowVersion)) {
    throw new ApprovalDecisionError('APPROVAL_VERSION_CONFLICT');
  }

  if (approval.status !== 'pending') {
    throw new ApprovalDecisionError('APPROVAL_NOT_PENDING');
  }

  if (!isUtcTimestamp(decidedAt) || Date.parse(decidedAt) >= Date.parse(approval.expiresAt)) {
    throw new ApprovalDecisionError('APPROVAL_EXPIRED');
  }

  if (!isUuid(auditId)) {
    throw new ApprovalDecisionError('APPROVAL_AUDIT_ID_INVALID');
  }

  const updatedApproval: Approval = {
    ...approval,
    status: input.decision,
    rowVersion: approval.rowVersion + 1,
    decidedBy: input.actor.subjectId,
    decidedAt,
    decisionComment: input.comment,
  };

  return {
    approval: updatedApproval,
    audit: {
      id: auditId,
      approvalId: approval.id,
      runId: approval.runId,
      actionDigest: approval.actionDigest,
      policyVersion: approval.policyVersion,
      decision: input.decision,
      actor: input.actor,
      decidedAt,
      comment: input.comment,
    },
  };
}
