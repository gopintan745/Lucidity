import type { Prisma, OutboxEvent } from '@prisma/client';

import type { PersistenceDatabase } from '../../persistence/database-client.js';

export const DEFAULT_OUTBOX_BATCH_SIZE = 50;
export const MAX_OUTBOX_BATCH_SIZE = 100;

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

  lockUnpublishedBatch(
    transaction: Prisma.TransactionClient,
    batchSize: number,
  ): Promise<OutboxEvent[]> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_OUTBOX_BATCH_SIZE) {
      throw new RangeError(`batchSize must be an integer between 1 and ${MAX_OUTBOX_BATCH_SIZE}`);
    }

    return transaction.$queryRaw<OutboxEvent[]>`
      SELECT
        id,
        tenant_id AS "tenantId",
        aggregate_type AS "aggregateType",
        aggregate_id AS "aggregateId",
        aggregate_sequence AS "aggregateSequence",
        event_type AS "eventType",
        schema_version AS "schemaVersion",
        payload,
        published_at AS "publishedAt",
        attempts,
        last_error AS "lastError",
        created_at AS "createdAt"
      FROM outbox_events
      WHERE published_at IS NULL
      ORDER BY created_at ASC, id ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    `;
  }

  async markPublished(id: string, publishedAt = new Date()): Promise<boolean> {
    const result = await this.database.outboxEvent.updateMany({
      where: { id, publishedAt: null },
      data: {
        publishedAt,
        attempts: { increment: 1 },
        lastError: null,
      },
    });

    return result.count === 1;
  }

  async recordPublishFailure(id: string): Promise<boolean> {
    const result = await this.database.outboxEvent.updateMany({
      where: { id, publishedAt: null },
      data: {
        attempts: { increment: 1 },
        lastError: 'publish failed',
      },
    });

    return result.count === 1;
  }
}
