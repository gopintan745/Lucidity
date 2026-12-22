import assert from 'node:assert/strict';
import test from 'node:test';

import { RunEventRepository } from '../../../dist/modules/events/run-event.repository.js';

test('event replay query is scope-filtered, sequence-ordered, and capped at 1,000 rows', async () => {
  let query;
  const repository = new RunEventRepository({
    runEvent: {
      async findMany(input) {
        query = input;
        return [];
      },
    },
  });
  const scope = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    runId: '00000000-0000-4000-8000-000000000003',
  };

  await repository.findAfter(scope, 17n);

  assert.deepEqual(query, {
    where: {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      runId: scope.runId,
      sequence: { gt: 17n },
    },
    orderBy: { sequence: 'asc' },
    take: 1_000,
  });
});
