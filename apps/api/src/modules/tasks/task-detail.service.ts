import type { PrismaClient } from '@prisma/client';
import { isUuid, type UUID } from '@lucidity-runtime/contracts';

import type { ApiProblem } from './create-task.validator.js';
import { createModuleRepositories } from '../../persistence/repositories.js';

export interface TaskDetailActorContext {
  readonly tenantId: UUID;
  readonly actorId: UUID;
  readonly workspaceId: UUID;
}

export interface PublicAgentRef {
  readonly id: UUID;
  readonly version: string;
}

export interface PublicRunSummary {
  readonly id: UUID;
  readonly attempt: number;
  readonly status: string;
  readonly placement: 'local' | 'cloud' | 'hybrid';
  readonly agent: PublicAgentRef;
  readonly policyVersion: string;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly workerId?: UUID;
  readonly leaseUntil?: string;
}

export interface TaskDetailResponse {
  readonly id: UUID;
  readonly ownerId: UUID;
  readonly projectId?: UUID;
  readonly objective: string;
  readonly agent: PublicAgentRef;
  readonly placement: 'local' | 'cloud' | 'hybrid';
  readonly status: string;
  readonly createdAt: string;
  readonly latestRunId?: UUID;
  readonly runs: readonly PublicRunSummary[];
}

export interface RunDetailResponse {
  readonly id: UUID;
  readonly taskId: UUID;
  readonly attempt: number;
  readonly status: string;
  readonly agent: PublicAgentRef;
  readonly placement: 'local' | 'cloud' | 'hybrid';
  readonly policyVersion: string;
  readonly workerId?: UUID;
  readonly leaseUntil?: string;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
}

export type TaskDetailHttpResult =
  | { readonly status: 200; readonly body: TaskDetailResponse }
  | { readonly status: 400 | 404; readonly body: ApiProblem };

export type RunDetailHttpResult =
  | { readonly status: 200; readonly body: RunDetailResponse }
  | { readonly status: 400 | 404; readonly body: ApiProblem };

function problem(
  status: 400 | 404,
  code: string,
  title: string,
  detail: string,
  field?: string,
): ApiProblem {
  return {
    type: `https://lucidity.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    code,
    detail,
    ...(field ? { field } : {}),
  };
}

function validateScope(actor: TaskDetailActorContext): ApiProblem | undefined {
  if (!isUuid(actor.tenantId)) {
    return problem(
      400,
      'VALIDATION_SCOPE_INVALID',
      'Invalid workspace scope',
      'tenantId must be a canonical UUID.',
      'tenantId',
    );
  }
  if (!isUuid(actor.actorId)) {
    return problem(
      400,
      'VALIDATION_SCOPE_INVALID',
      'Invalid actor scope',
      'actorId must be a canonical UUID.',
      'actorId',
    );
  }
  if (!isUuid(actor.workspaceId)) {
    return problem(
      400,
      'VALIDATION_SCOPE_INVALID',
      'Invalid workspace scope',
      'workspaceId must be a canonical UUID.',
      'workspaceId',
    );
  }
  return undefined;
}

function placement(value: 'LOCAL' | 'CLOUD' | 'HYBRID'): 'local' | 'cloud' | 'hybrid' {
  if (value === 'CLOUD') return 'cloud';
  if (value === 'HYBRID') return 'hybrid';
  return 'local';
}

function status(value: string): string {
  return value.toLowerCase();
}

function profile(profileId: string, agentVersion: string): PublicAgentRef {
  const separator = profileId.indexOf(':');
  if (separator > 0) {
    return {
      id: profileId.slice(0, separator) as UUID,
      version: agentVersion,
    };
  }
  return {
    id: '00000000-0000-4000-8000-000000000000' as UUID,
    version: agentVersion,
  };
}

function policyVersion(snapshot: unknown): string {
  if (
    typeof snapshot === 'object' &&
    snapshot !== null &&
    'version' in snapshot &&
    typeof (snapshot as { version?: unknown }).version === 'string'
  ) {
    return (snapshot as { version: string }).version;
  }
  return 'unknown';
}

export class TaskDetailService {
  constructor(private readonly prisma: PrismaClient) {}

  async findTask(actor: TaskDetailActorContext, taskId: string): Promise<TaskDetailHttpResult> {
    const scopeProblem = validateScope(actor);
    if (scopeProblem) return { status: scopeProblem.status as 400, body: scopeProblem };
    if (!isUuid(taskId)) {
      return {
        status: 400,
        body: problem(
          400,
          'VALIDATION_SCOPE_INVALID',
          'Invalid task scope',
          'taskId must be a canonical UUID.',
          'taskId',
        ),
      };
    }

    const repositories = createModuleRepositories(this.prisma);
    const task = await repositories.tasks.findDetail({
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      taskId: taskId as UUID,
    });
    if (!task) {
      return {
        status: 404,
        body: problem(
          404,
          'TASK_NOT_FOUND',
          'Task not found',
          'Task is outside scope or does not exist.',
          'taskId',
        ),
      };
    }

    const runs: PublicRunSummary[] = task.runs.map((run) => ({
      id: run.id as UUID,
      attempt: run.attempt,
      status: status(run.status),
      placement: placement(run.placement),
      agent: profile(task.profileId, run.agentVersion),
      policyVersion: policyVersion(run.policySnapshot),
      createdAt: run.createdAt.toISOString(),
      ...(run.startedAt ? { startedAt: run.startedAt.toISOString() } : {}),
      ...(run.endedAt ? { endedAt: run.endedAt.toISOString() } : {}),
    }));

    const response: TaskDetailResponse = {
      id: task.id as UUID,
      ownerId: task.createdBy as UUID,
      ...(task.projectId ? { projectId: task.projectId as UUID } : {}),
      objective: task.userMessage,
      agent: profile(task.profileId, task.runs[0]?.agentVersion ?? ''),
      placement: placement(task.placement),
      status: status(task.status),
      createdAt: task.createdAt.toISOString(),
      ...(task.runs[0] ? { latestRunId: task.runs[0].id as UUID } : {}),
      runs,
    };
    return { status: 200, body: response };
  }

  async findRun(actor: TaskDetailActorContext, runId: string): Promise<RunDetailHttpResult> {
    const scopeProblem = validateScope(actor);
    if (scopeProblem) return { status: scopeProblem.status as 400, body: scopeProblem };
    if (!isUuid(runId)) {
      return {
        status: 400,
        body: problem(
          400,
          'VALIDATION_SCOPE_INVALID',
          'Invalid run scope',
          'runId must be a canonical UUID.',
          'runId',
        ),
      };
    }

    const repositories = createModuleRepositories(this.prisma);
    const run = await repositories.runs.findDetail({
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      runId: runId as UUID,
    });
    if (!run) {
      return {
        status: 404,
        body: problem(
          404,
          'RUN_NOT_FOUND',
          'Run not found',
          'Run is outside scope or does not exist.',
          'runId',
        ),
      };
    }

    const lease = run.workerLeases[0];
    const response: RunDetailResponse = {
      id: run.id as UUID,
      taskId: run.taskId as UUID,
      attempt: run.attempt,
      status: status(run.status),
      agent: profile(run.task.profileId, run.agentVersion),
      placement: placement(run.placement),
      policyVersion: policyVersion(run.policySnapshot),
      ...(lease
        ? { workerId: lease.workerId as UUID, leaseUntil: lease.expiresAt.toISOString() }
        : {}),
      createdAt: run.createdAt.toISOString(),
      ...(run.startedAt ? { startedAt: run.startedAt.toISOString() } : {}),
      ...(run.endedAt ? { endedAt: run.endedAt.toISOString() } : {}),
    };
    return { status: 200, body: response };
  }
}
