import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import { handleCreateTaskHttp } from '../dist/modules/tasks/create-task.http.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'POST /v1/tasks validates, creates task/run/event/outbox, and reuses idempotency',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const actorId = randomUUID();

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Create task HTTP test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'Create task HTTP workspace' },
      });

      const body = {
        workspaceId,
        agent: { id: randomUUID(), version: 'agent-1.0.0' },
        objective: 'Summarize the supplied documents',
        placement: 'local',
        limits: {
          maxSteps: 20,
          maxToolCalls: 10,
          maxTokens: 50_000,
          timeoutMs: 300_000,
          maxRetries: 2,
        },
        inputArtifactIds: [randomUUID()],
        idempotencyKey: 'create-task-integration-001',
        metadata: { source: 'http-contract-fixture' },
      };

      const invalid = await handleCreateTaskHttp(
        prisma,
        { tenantId, actorId },
        {
          ...body,
          placement: 'local_only',
        },
      );
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.code, 'VALIDATION_PLACEMENT_INVALID');

      const created = await handleCreateTaskHttp(prisma, { tenantId, actorId }, body);
      assert.equal(created.status, 201);
      assert.ok(created.body.taskId);
      assert.ok(created.body.runId);

      const task = await prisma.task.findUniqueOrThrow({ where: { id: created.body.taskId } });
      const run = await prisma.run.findUniqueOrThrow({ where: { id: created.body.runId } });
      assert.equal(task.status, 'QUEUED');
      assert.equal(run.status, 'QUEUED');
      assert.equal(run.attempt, 1);

      assert.equal(
        await prisma.runEvent.count({
          where: { runId: run.id, sequence: 1n, type: 'run.queued', schemaVersion: 1 },
        }),
        1,
      );
      assert.equal(
        await prisma.outboxEvent.count({
          where: {
            tenantId,
            aggregateType: 'run',
            aggregateId: run.id,
            aggregateSequence: 1n,
            eventType: 'run.queued',
          },
        }),
        1,
      );

      const replay = await handleCreateTaskHttp(prisma, { tenantId, actorId }, body);
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.body, created.body);

      const conflict = await handleCreateTaskHttp(
        prisma,
        { tenantId, actorId },
        {
          ...body,
          objective: 'A different objective',
        },
      );
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.code, 'IDEMPOTENCY_KEY_CONFLICT');

      assert.equal(await prisma.task.count({ where: { tenantId } }), 1);
      assert.equal(await prisma.run.count({ where: { tenantId } }), 1);
    } finally {
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      // RunEvent is append-only and remains isolated in the disposable database.
    }
  },
);
