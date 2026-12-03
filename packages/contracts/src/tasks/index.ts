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
