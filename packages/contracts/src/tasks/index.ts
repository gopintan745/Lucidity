import type { UUID } from '../ids/index.js';
import type { Placement } from '../index.js';

export type TaskStatus =
  'queued' | 'active' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled';

const taskTransitions: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  queued: ['active'],
  active: ['waiting_approval', 'succeeded', 'failed', 'cancelled'],
  waiting_approval: ['active'],
  succeeded: [],
  failed: [],
  cancelled: [],
};

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return taskTransitions[from].includes(to);
}

export function transitionTaskStatus(from: TaskStatus, to: TaskStatus): TaskStatus {
  if (!canTransitionTask(from, to)) {
    throw new Error(`Invalid task status transition: ${from} -> ${to}`);
  }

  return to;
}

export interface AgentRef {
  readonly id: UUID;
  readonly version: string;
}

export interface CreateTaskInput {
  readonly projectId?: UUID;
  readonly agent: AgentRef;
  readonly objective: string;
  readonly placement?: Placement;
  readonly inputArtifactIds?: readonly UUID[];
  readonly idempotencyKey: string;
  readonly metadata?: Readonly<Record<string, string>>;
}
