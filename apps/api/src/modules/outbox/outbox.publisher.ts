import type { OutboxEvent, PrismaClient } from '@prisma/client';

import {
  DEFAULT_OUTBOX_BATCH_SIZE,
  MAX_OUTBOX_BATCH_SIZE,
  OutboxRepository,
} from './outbox.repository.js';

export type OutboxTransport = (event: OutboxEvent) => Promise<void>;

export interface OutboxPollResult {
  readonly polled: number;
  readonly published: number;
}

export class OutboxPublisher {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly transport: OutboxTransport,
    private readonly batchSize = DEFAULT_OUTBOX_BATCH_SIZE,
  ) {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_OUTBOX_BATCH_SIZE) {
      throw new RangeError(`batchSize must be an integer between 1 and ${MAX_OUTBOX_BATCH_SIZE}`);
    }
  }

  async pollOnce(): Promise<OutboxPollResult> {
    let publishFailed = false;
    let publishError: unknown;

    const result = await this.prisma.$transaction(async (transaction) => {
      const repository = new OutboxRepository(transaction);
      const events = await repository.lockUnpublishedBatch(transaction, this.batchSize);
      let published = 0;

      for (const event of events) {
        try {
          await this.transport(event);
        } catch (error) {
          await repository.recordPublishFailure(event.id);
          publishFailed = true;
          publishError = error;
          break;
        }

        if (await repository.markPublished(event.id)) {
          published += 1;
        }
      }

      return { polled: events.length, published };
    });

    if (publishFailed) {
      throw publishError;
    }

    return result;
  }
}
