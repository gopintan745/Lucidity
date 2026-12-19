import type { Prisma, PrismaClient } from '@prisma/client';

export type PersistenceDatabase = PrismaClient | Prisma.TransactionClient;

export interface TenantWorkspaceScope {
  readonly tenantId: string;
  readonly workspaceId: string;
}

export interface TaskScope extends TenantWorkspaceScope {
  readonly taskId: string;
}

export interface RunScope extends TenantWorkspaceScope {
  readonly runId: string;
}

export interface RunStepScope extends RunScope {
  readonly stepId: string;
}

export interface RunCheckpointScope extends RunScope {
  readonly checkpointId: string;
}
