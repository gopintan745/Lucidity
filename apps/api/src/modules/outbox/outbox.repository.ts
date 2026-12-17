import type { Prisma, OutboxEvent } from '@prisma/client';

import type { PersistenceDatabase } from '../../persistence/database-client.js';

export type OutboxDispatchIntent = Pick<
  Prisma.OutboxEventUncheckedCreateInput,
  | 'id'
  | 'tenantId'
  | 'aggregateType'
  | 'aggregateId'
  | 'aggregateSequence'
  | 'eventType'
  | 'schemaVersion'
  | 'payload'
>;

export class OutboxRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  enqueue(input: OutboxDispatchIntent): Promise<OutboxEvent> {
    return this.database.outboxEvent.create({ data: input });
  }
}
