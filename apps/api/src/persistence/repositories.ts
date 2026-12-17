import type { Prisma, PrismaClient } from '@prisma/client';

import { RunEventRepository } from '../modules/events/run-event.repository.js';
import { OutboxRepository } from '../modules/outbox/outbox.repository.js';
import { RunRepository } from '../modules/runs/run.repository.js';
import { TaskRepository } from '../modules/tasks/task.repository.js';
import type { PersistenceDatabase } from './database-client.js';

export interface ModuleRepositories {
  readonly tasks: TaskRepository;
  readonly runs: RunRepository;
  readonly events: RunEventRepository;
  readonly outbox: OutboxRepository;
}

export function createModuleRepositories(
  database: PrismaClient | Prisma.TransactionClient,
): ModuleRepositories {
  const persistenceDatabase: PersistenceDatabase = database;

  return {
    tasks: new TaskRepository(persistenceDatabase),
    runs: new RunRepository(persistenceDatabase),
    events: new RunEventRepository(persistenceDatabase),
    outbox: new OutboxRepository(persistenceDatabase),
  };
}
