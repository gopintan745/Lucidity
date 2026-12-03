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
