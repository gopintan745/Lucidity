import type { Prisma, RunEvent } from '@prisma/client';

import type { PersistenceDatabase, RunScope } from '../../persistence/database-client.js';

export class RunEventRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  async nextSequence(scope: RunScope): Promise<bigint> {
    const latestEvent = await this.database.runEvent.findFirst({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });

    return (latestEvent?.sequence ?? 0n) + 1n;
  }

  append(input: Prisma.RunEventUncheckedCreateInput): Promise<RunEvent> {
    return this.database.runEvent.create({ data: input });
  }
}
