import type { PrismaClient } from '@prisma/client';
import type { UUID } from '@lucidity-runtime/contracts';

import {
  TaskDetailService,
  type RunDetailHttpResult,
  type TaskDetailHttpResult,
} from './task-detail.service.js';

export interface TaskDetailHttpRequest {
  readonly tenantId: string;
  readonly actorId: string;
  readonly workspaceId: string;
  readonly taskId: string;
}

export interface RunDetailHttpRequest {
  readonly tenantId: string;
  readonly actorId: string;
  readonly workspaceId: string;
  readonly runId: string;
}

export async function handleGetTaskHttp(
  prisma: PrismaClient,
  request: TaskDetailHttpRequest,
): Promise<TaskDetailHttpResult> {
  return new TaskDetailService(prisma).findTask(
    {
      tenantId: request.tenantId as UUID,
      actorId: request.actorId as UUID,
      workspaceId: request.workspaceId as UUID,
    },
    request.taskId,
  );
}

export async function handleGetRunHttp(
  prisma: PrismaClient,
  request: RunDetailHttpRequest,
): Promise<RunDetailHttpResult> {
  return new TaskDetailService(prisma).findRun(
    {
      tenantId: request.tenantId as UUID,
      actorId: request.actorId as UUID,
      workspaceId: request.workspaceId as UUID,
    },
    request.runId,
  );
}
