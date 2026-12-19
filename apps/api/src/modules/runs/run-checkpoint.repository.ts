import type { Prisma, RunCheckpoint } from '@prisma/client';

import type {
  PersistenceDatabase,
  RunCheckpointScope,
  RunScope,
} from '../../persistence/database-client.js';

export class RunCheckpointRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  create(input: Prisma.RunCheckpointUncheckedCreateInput): Promise<RunCheckpoint> {
    return this.database.runCheckpoint.create({ data: input });
  }

  findScoped(scope: RunCheckpointScope): Promise<RunCheckpoint | null> {
    return this.database.runCheckpoint.findFirst({
      where: {
        id: scope.checkpointId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
    });
  }

  listForRun(scope: RunScope): Promise<RunCheckpoint[]> {
    return this.database.runCheckpoint.findMany({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
}
