import { randomUUID } from 'node:crypto';

import { RunStatus, TaskStatus, type PrismaClient } from '@prisma/client';
import { isUuid, type UUID } from '@lucidity-runtime/contracts';

import type { RunScope, TaskScope } from '../../persistence/database-client.js';
import { createModuleRepositories } from '../../persistence/repositories.js';
import { TaskDetailService, type RunDetailResponse } from './task-detail.service.js';
import type { CancelRunInput } from './cancel-run.validator.js';
import type { ApiProblem } from './create-task.validator.js';

export interface CancelRunActorContext {
  readonly tenantId: string;
  readonly actorId: string;
  readonly workspaceId: string;
}

export type CancelRunHttpResult =
  | { readonly status: 202; readonly body: { readonly run: RunDetailResponse } }
  | { readonly status: 400 | 404 | 409; readonly body: ApiProblem };

const CANCELLABLE_RUN_STATUSES: RunStatus[] = [
  RunStatus.QUEUED,
  RunStatus.PROVISIONING,
  RunStatus.RUNNING,
  RunStatus.WAITING_APPROVAL,
  RunStatus.PAUSED,
];

const CANCELLABLE_TASK_STATUSES: TaskStatus[] = [
  TaskStatus.QUEUED,
  TaskStatus.ACTIVE,
  TaskStatus.WAITING_APPROVAL,
];

type CancellationOutcome =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'task-conflict' };

class TaskStatusRaceError extends Error {}

function problem(
  status: 400 | 404 | 409,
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

export class CancelRunService {
  constructor(private readonly prisma: PrismaClient) {}

  async cancel(
    actor: CancelRunActorContext,
    runId: string,
    input: CancelRunInput,
  ): Promise<CancelRunHttpResult> {
    if (!isUuid(actor.tenantId) || !isUuid(actor.actorId) || !isUuid(actor.workspaceId)) {
      return {
        status: 400,
        body: problem(
          400,
          'VALIDATION_SCOPE_INVALID',
          'Invalid run scope',
          'Tenant, actor, and workspace scope must be canonical UUIDs.',
        ),
      };
    }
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

    const scope: RunScope = {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      runId,
    };
    let outcome: CancellationOutcome;

    try {
      outcome = await this.prisma.$transaction(async (transaction) => {
        const repositories = createModuleRepositories(transaction);
        const run = await repositories.runs.findScoped(scope);
        if (!run) return { kind: 'not-found' };
        if (run.status === RunStatus.CANCELLED) return { kind: 'cancelled' };
        if (!CANCELLABLE_RUN_STATUSES.includes(run.status)) return { kind: 'conflict' };

        const taskScope: TaskScope = {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          taskId: run.taskId,
        };
        const task = await repositories.tasks.findScoped(taskScope);
        if (!task) return { kind: 'not-found' };

        const latestRun = await transaction.run.findFirst({
          where: {
            tenantId: actor.tenantId,
            workspaceId: actor.workspaceId,
            taskId: run.taskId,
          },
          orderBy: { attempt: 'desc' },
          select: { id: true },
        });
        const isLatestRun = latestRun?.id === run.id;
        if (
          isLatestRun &&
          task.status !== TaskStatus.CANCELLED &&
          !CANCELLABLE_TASK_STATUSES.includes(task.status)
        ) {
          return { kind: 'task-conflict' };
        }

        const now = new Date();
        const changed = await transaction.run.updateMany({
          where: {
            id: run.id,
            tenantId: actor.tenantId,
            workspaceId: actor.workspaceId,
            status: { in: CANCELLABLE_RUN_STATUSES },
          },
          data: { status: RunStatus.CANCELLED, endedAt: now },
        });
        if (changed.count !== 1) {
          const currentRun = await repositories.runs.findScoped(scope);
          if (currentRun?.status === RunStatus.CANCELLED) return { kind: 'cancelled' };
          return currentRun ? { kind: 'conflict' } : { kind: 'not-found' };
        }

        if (isLatestRun && task.status !== TaskStatus.CANCELLED) {
          const taskChanged = await transaction.task.updateMany({
            where: {
              id: task.id,
              tenantId: actor.tenantId,
              workspaceId: actor.workspaceId,
              status: { in: CANCELLABLE_TASK_STATUSES },
            },
            data: { status: TaskStatus.CANCELLED },
          });
          if (taskChanged.count !== 1) {
            const currentTask = await repositories.tasks.findScoped(taskScope);
            if (currentTask?.status !== TaskStatus.CANCELLED) throw new TaskStatusRaceError();
          }
        }

        const sequence = await repositories.events.nextSequence(scope);
        await repositories.events.append({
          id: randomUUID(),
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          runId: run.id,
          sequence,
          type: 'run.cancelled',
          schemaVersion: 1,
          occurredAt: now,
          traceId: randomUUID(),
          data: {
            runId: run.id,
            taskId: run.taskId,
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
          },
        });

        return { kind: 'cancelled' };
      });
    } catch (error) {
      if (error instanceof TaskStatusRaceError) {
        return {
          status: 409,
          body: problem(
            409,
            'RUN_CANCELLATION_CONFLICT',
            'Run cannot be cancelled',
            'The task state changed while cancellation was being applied.',
          ),
        };
      }
      throw error;
    }

    if (outcome.kind === 'not-found') {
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
    if (outcome.kind === 'conflict') {
      return {
        status: 409,
        body: problem(
          409,
          'RUN_NOT_CANCELLABLE',
          'Run cannot be cancelled',
          'The run is already in a terminal state.',
        ),
      };
    }
    if (outcome.kind === 'task-conflict') {
      return {
        status: 409,
        body: problem(
          409,
          'TASK_STATE_CONFLICT',
          'Task cannot be cancelled',
          'The task is already in a terminal state.',
        ),
      };
    }

    const detail = await new TaskDetailService(this.prisma).findRun(
      {
        tenantId: actor.tenantId as UUID,
        actorId: actor.actorId as UUID,
        workspaceId: actor.workspaceId as UUID,
      },
      runId,
    );
    if (detail.status !== 200) {
      return { status: detail.status, body: detail.body };
    }
    return { status: 202, body: { run: detail.body } };
  }
}
