import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import { OutboxRepository } from '../dist/modules/outbox/outbox.repository.js';
import { TaskRepository } from '../dist/modules/tasks/task.repository.js';
import { withOutboxTransaction } from '../dist/persistence/outbox-transaction.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

async function removeTenant(tenantId) {
  await prisma.outboxEvent.deleteMany({ where: { tenantId } });
  await prisma.task.deleteMany({ where: { tenantId } });
  await prisma.workspace.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
}

function outboxIntent(tenantId, aggregateId) {
  return {
    id: randomUUID(),
    tenantId,
    aggregateType: 'task',
    aggregateId,
    aggregateSequence: 1n,
    eventType: 'task.created',
    schemaVersion: 1,
    payload: { taskId: aggregateId },
  };
}

test(
  'domain records and dispatch intent commit together',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const taskId = randomUUID();

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox integration test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'Outbox integration workspace' },
      });

      const persistedTaskId = await withOutboxTransaction(
        prisma,
        outboxIntent(tenantId, taskId),
        async ({ tasks }) => {
          const task = await tasks.create({
            id: taskId,
            tenantId,
            workspaceId,
            createdBy: randomUUID(),
            profileId: 'test',
            userMessage: 'transactional outbox integration test',
            placement: 'LOCAL',
          });

          return task.id;
        },
      );

      assert.equal(persistedTaskId, taskId);
      assert.ok(await prisma.task.findUnique({ where: { id: taskId } }));
      const outboxEvent = await prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: taskId },
      });
      assert.equal(outboxEvent.tenantId, tenantId);
    } finally {
      await removeTenant(tenantId);
    }
  },
);

test(
  'outbox uniqueness failure rolls back domain state',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const aggregateId = randomUUID();
    const rejectedTaskId = randomUUID();

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox rollback test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'Outbox rollback workspace' },
      });
      await new TaskRepository(prisma).create({
        id: aggregateId,
        tenantId,
        workspaceId,
        createdBy: randomUUID(),
        profileId: 'test',
        userMessage: 'existing aggregate',
        placement: 'LOCAL',
      });

      const duplicateIntent = outboxIntent(tenantId, aggregateId);
      await new OutboxRepository(prisma).enqueue(duplicateIntent);

      await assert.rejects(
        withOutboxTransaction(prisma, { ...duplicateIntent, id: randomUUID() }, async ({ tasks }) =>
          tasks.create({
            id: rejectedTaskId,
            tenantId,
            workspaceId,
            createdBy: randomUUID(),
            profileId: 'test',
            userMessage: 'must roll back',
            placement: 'LOCAL',
          }),
        ),
        (error) => error.code === 'P2002',
      );

      assert.equal(await prisma.task.findUnique({ where: { id: rejectedTaskId } }), null);
    } finally {
      await removeTenant(tenantId);
    }
  },
);
