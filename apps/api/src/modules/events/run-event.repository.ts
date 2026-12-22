import type { Prisma, RunEvent } from '@prisma/client';
import { EVENT_JSON_LIMITS } from '@lucidity-runtime/contracts';

import type { PersistenceDatabase, RunScope } from '../../persistence/database-client.js';

export const RUN_EVENT_STREAM_PAGE_SIZE = EVENT_JSON_LIMITS.maxArrayLength;

export class RunEventRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  findSequenceById(scope: RunScope, eventId: string): Promise<{ sequence: bigint } | null> {
    return this.database.runEvent.findFirst({
      where: {
        id: eventId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
      },
      select: { sequence: true },
    });
  }

  findAfter(scope: RunScope, sequence: bigint): Promise<RunEvent[]> {
    return this.database.runEvent.findMany({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
        sequence: { gt: sequence },
      },
      orderBy: { sequence: 'asc' },
      take: RUN_EVENT_STREAM_PAGE_SIZE,
    });
  }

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
