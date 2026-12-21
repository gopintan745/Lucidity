import type { Prisma, Run, RunStatus } from '@prisma/client';

import type { PersistenceDatabase, RunScope } from '../../persistence/database-client.js';

export class RunRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  create(input: Prisma.RunUncheckedCreateInput): Promise<Run> {
    return this.database.run.create({ data: input });
  }

  findFirstAttempt(taskId: string): Promise<Run | null> {
    return this.database.run.findFirst({
      where: { taskId, attempt: 1 },
    });
  }

  findScoped(scope: RunScope): Promise<Run | null> {
    return this.database.run.findFirst({
      where: {
        id: scope.runId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
      },
    });
  }

  async updateStatus(
    scope: RunScope,
    expectedStatus: RunStatus,
    nextStatus: RunStatus,
  ): Promise<boolean> {
    const result = await this.database.run.updateMany({
      where: {
        id: scope.runId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        status: expectedStatus,
      },
      data: { status: nextStatus },
    });

    return result.count === 1;
  }
}
