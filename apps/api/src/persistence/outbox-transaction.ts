import type { PrismaClient } from '@prisma/client';

import {
  OutboxRepository,
  type OutboxDispatchIntent,
} from '../modules/outbox/outbox.repository.js';
import { createModuleRepositories, type ModuleRepositories } from './repositories.js';

type DomainRepositories = Pick<
  ModuleRepositories,
  'tasks' | 'runs' | 'steps' | 'checkpoints' | 'events'
>;

export function withOutboxTransaction<Result>(
  prisma: PrismaClient,
  intent: OutboxDispatchIntent,
  persistDomainState: (repositories: DomainRepositories) => Promise<Result>,
): Promise<Result> {
  return prisma.$transaction(async (transaction) => {
    const repositories = createModuleRepositories(transaction);
    const result = await persistDomainState(repositories);
    await new OutboxRepository(transaction).enqueue(intent);
    return result;
  });
}
