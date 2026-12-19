import type { Prisma, RunStep, StepStatus } from '@prisma/client';

import type {
  PersistenceDatabase,
  RunScope,
  RunStepScope,
} from '../../persistence/database-client.js';

export class RunStepRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  create(input: Prisma.RunStepUncheckedCreateInput): Promise<RunStep> {
    return this.database.runStep.create({ data: input });
  }

  findScoped(scope: RunStepScope): Promise<RunStep | null> {
    return this.database.runStep.findFirst({
      where: {
        id: scope.stepId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
    });
  }

  listForRun(scope: RunScope): Promise<RunStep[]> {
    return this.database.runStep.findMany({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
      orderBy: [{ sequence: 'asc' }, { attempt: 'asc' }],
    });
  }

  async updateStatus(
    scope: RunStepScope,
    expectedStatus: StepStatus,
    nextStatus: StepStatus,
  ): Promise<boolean> {
    const result = await this.database.runStep.updateMany({
      where: {
        id: scope.stepId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
        status: expectedStatus,
      },
      data: { status: nextStatus },
    });

    return result.count === 1;
  }
}
