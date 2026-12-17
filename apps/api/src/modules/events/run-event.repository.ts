import type { Prisma, RunEvent } from '@prisma/client';

import type { PersistenceDatabase } from '../../persistence/database-client.js';

export class RunEventRepository {
  constructor(private readonly database: PersistenceDatabase) {}

  append(input: Prisma.RunEventUncheckedCreateInput): Promise<RunEvent> {
    return this.database.runEvent.create({ data: input });
  }
}
