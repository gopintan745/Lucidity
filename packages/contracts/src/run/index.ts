import type { UUID } from '../ids/index.js';
import type { ModelProfile } from '../model/index.js';
import type { AgentRef } from '../tasks/index.js';
import type { Placement } from '../index.js';

export type RunStatus =
  | 'queued'
  | 'provisioning'
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';

const runTransitions: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: ['provisioning'],
  provisioning: ['running'],
  running: ['waiting_approval', 'paused', 'succeeded', 'failed', 'cancelled', 'expired'],
  waiting_approval: ['running'],
  paused: ['running'],
  succeeded: [],
  failed: [],
  cancelled: [],
  expired: [],
};

export function canTransitionRun(from: RunStatus, to: RunStatus): boolean {
  return runTransitions[from].includes(to);
}

export function transitionRunStatus(from: RunStatus, to: RunStatus): RunStatus {
  if (!canTransitionRun(from, to)) {
    throw new Error(`Invalid run status transition: ${from} -> ${to}`);
  }

  return to;
}

export interface RunLimits {
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly maxTokens?: number;
  readonly timeoutMs: number;
  readonly maxRetries: number;
}

export interface CreateRunInput {
  readonly taskId: UUID;
  readonly reason?: string;
}

export interface ResolvedAgentProfile {
  readonly agent: AgentRef;
  readonly model: ModelProfile;
  readonly limits: RunLimits;
  readonly placement: Placement;
}

export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface PolicySnapshot {
  readonly version: string;
  readonly rules: Readonly<Record<string, JsonValue>>;
}

export interface ResolvedRunProfile {
  readonly agent: ResolvedAgentProfile;
  readonly policy: PolicySnapshot;
}

export interface RunInput {
  readonly taskId: UUID;
  readonly runId: UUID;
  readonly workspaceId: UUID;
  readonly agentVersion: string;
  readonly userMessage: string;
  readonly placement: Placement;
  readonly limits: RunLimits;
  readonly resolvedProfile: ResolvedRunProfile;
}
