import type { Prisma, Task, TaskStatus } from '@prisma/client';

import type { PersistenceDatabase, TaskScope } from '../../persistence/database-client.js';

export class TaskRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  create(input: Prisma.TaskUncheckedCreateInput): Promise<Task> {
    return this.database.task.create({ data: input });
  }

  findByIdempotency(
    tenantId: string,
    createdBy: string,
    idempotencyKey: string,
  ): Promise<Task | null> {
    return this.database.task.findFirst({
      where: { tenantId, createdBy, idempotencyKey },
    });
  }

  findScoped(scope: TaskScope): Promise<Task | null> {
    return this.database.task.findFirst({
      where: {
        id: scope.taskId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
      },
    });
  }

  async updateStatus(
    scope: TaskScope,
    expectedStatus: TaskStatus,
    nextStatus: TaskStatus,
  ): Promise<boolean> {
    const result = await this.database.task.updateMany({
      where: {
        id: scope.taskId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        status: expectedStatus,
      },
      data: { status: nextStatus },
    });

    return result.count === 1;
  }
}
