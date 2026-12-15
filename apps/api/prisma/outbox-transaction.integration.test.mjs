import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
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
      const persistedTaskId = await withOutboxTransaction(
        prisma,
        outboxIntent(tenantId, taskId),
        async (transaction) => {
          await transaction.tenant.create({
            data: { id: tenantId, slug: tenantId, displayName: 'Outbox integration test' },
          });
          await transaction.workspace.create({
            data: { id: workspaceId, tenantId, name: 'Outbox integration workspace' },
          });
          const task = await transaction.task.create({
            data: {
              id: taskId,
              tenantId,
              workspaceId,
              createdBy: randomUUID(),
              profileId: 'test',
              userMessage: 'transactional outbox integration test',
              placement: 'LOCAL',
            },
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
      await prisma.task.create({
        data: {
          id: aggregateId,
          tenantId,
          workspaceId,
          createdBy: randomUUID(),
          profileId: 'test',
          userMessage: 'existing aggregate',
          placement: 'LOCAL',
        },
      });

      const duplicateIntent = outboxIntent(tenantId, aggregateId);
      await prisma.outboxEvent.create({ data: duplicateIntent });

      await assert.rejects(
        withOutboxTransaction(
          prisma,
          { ...duplicateIntent, id: randomUUID() },
          async (transaction) =>
            transaction.task.create({
              data: {
                id: rejectedTaskId,
                tenantId,
                workspaceId,
                createdBy: randomUUID(),
                profileId: 'test',
                userMessage: 'must roll back',
                placement: 'LOCAL',
              },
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
