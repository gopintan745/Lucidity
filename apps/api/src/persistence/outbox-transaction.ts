import type { Prisma, PrismaClient } from '@prisma/client';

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

export function withOutboxTransaction<Result>(
  prisma: PrismaClient,
  intent: OutboxDispatchIntent,
  persistDomainState: (transaction: Prisma.TransactionClient) => Promise<Result>,
): Promise<Result> {
  return prisma.$transaction(async (transaction) => {
    const result = await persistDomainState(transaction);
    await transaction.outboxEvent.create({ data: intent });
    return result;
  });
}
