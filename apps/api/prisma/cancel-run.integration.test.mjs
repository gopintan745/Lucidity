import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { ApiModule } from '../dist/http/api.module.js';
import { ApiProblemFilter } from '../dist/http/api-problem.filter.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'POST run cancel is scoped, idempotent, and persists one ordered cancellation event',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const otherWorkspaceId = randomUUID();
    const actorId = randomUUID();

    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, displayName: 'Cancel run integration test' },
    });
    await prisma.workspace.createMany({
      data: [
        { id: workspaceId, tenantId, name: 'Authorized cancel workspace' },
        { id: otherWorkspaceId, tenantId, name: 'Other cancel workspace' },
      ],
    });

    async function createRun(
      scopeWorkspaceId = workspaceId,
      runStatus = 'QUEUED',
      taskStatus = 'QUEUED',
    ) {
      const taskId = randomUUID();
      const runId = randomUUID();
      await prisma.task.create({
        data: {
          id: taskId,
          tenantId,
          workspaceId: scopeWorkspaceId,
          createdBy: actorId,
          idempotencyKey: `cancel-run-${runId}`,
          profileId: `${randomUUID()}:agent-1.0.0`,
          userMessage: 'Cancellation fixture',
          placement: 'LOCAL',
          status: taskStatus,
        },
      });
      await prisma.run.create({
        data: {
          id: runId,
          tenantId,
          workspaceId: scopeWorkspaceId,
          taskId,
          attempt: 1,
          status: runStatus,
          placement: 'LOCAL',
          agentVersion: 'agent-1.0.0',
          policySnapshot: { version: 'cancel-test-v1' },
        },
      });
      await prisma.runEvent.create({
        data: {
          tenantId,
          workspaceId: scopeWorkspaceId,
          runId,
          sequence: 1n,
          type: 'run.queued',
          schemaVersion: 1,
          occurredAt: new Date(),
          traceId: randomUUID(),
          data: { runId, taskId },
        },
      });
      return { runId, taskId };
    }

    const cancellable = await createRun();
    const invalidBodyRun = await createRun();
    const terminal = await createRun(workspaceId, 'SUCCEEDED', 'SUCCEEDED');
    const conflictingTask = await createRun(workspaceId, 'RUNNING', 'SUCCEEDED');
    const outOfScope = await createRun(otherWorkspaceId);
    const actorContextResolver = {
      async resolve() {
        return {
          kind: 'authorized',
          context: { tenantId, actorId, workspaceId },
        };
      },
    };
    const app = await NestFactory.create(ApiModule.register({ prisma, actorContextResolver }), {
      logger: false,
    });
    app.useGlobalFilters(new ApiProblemFilter());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    const endpoint = (runId) => `http://127.0.0.1:${address.port}/v1/runs/${runId}/cancel`;

    try {
      const cancellationBody = { reason: 'User requested cancellation' };
      const responses = await Promise.all(
        [0, 1].map(() =>
          fetch(endpoint(cancellable.runId), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(cancellationBody),
          }),
        ),
      );
      assert.deepEqual(
        responses.map((response) => response.status),
        [202, 202],
      );
      const responseBodies = await Promise.all(responses.map((response) => response.json()));
      assert.deepEqual(responseBodies[0], responseBodies[1]);
      assert.equal(responseBodies[0].run.id, cancellable.runId);
      assert.equal(responseBodies[0].run.status, 'cancelled');

      const run = await prisma.run.findUniqueOrThrow({ where: { id: cancellable.runId } });
      const task = await prisma.task.findUniqueOrThrow({ where: { id: cancellable.taskId } });
      assert.equal(run.status, 'CANCELLED');
      assert.ok(run.endedAt);
      assert.equal(task.status, 'CANCELLED');

      const events = await prisma.runEvent.findMany({
        where: { runId: cancellable.runId, type: 'run.cancelled' },
        orderBy: { sequence: 'asc' },
      });
      assert.equal(events.length, 1);
      assert.equal(events[0].sequence, 2n);
      assert.equal(events[0].data.reason, cancellationBody.reason);

      const replay = await fetch(endpoint(cancellable.runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'A later duplicate request' }),
      });
      assert.equal(replay.status, 202);
      assert.deepEqual(await replay.json(), responseBodies[0]);
      assert.equal(
        await prisma.runEvent.count({
          where: { runId: cancellable.runId, type: 'run.cancelled' },
        }),
        1,
      );

      const invalid = await fetch(endpoint(invalidBodyRun.runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 12 }),
      });
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).code, 'VALIDATION_CANCEL_REASON_INVALID');
      assert.equal(
        (await prisma.run.findUniqueOrThrow({ where: { id: invalidBodyRun.runId } })).status,
        'QUEUED',
      );
      assert.equal(
        await prisma.runEvent.count({
          where: { runId: invalidBodyRun.runId, type: 'run.cancelled' },
        }),
        0,
      );

      const invalidId = await fetch(endpoint('not-a-uuid'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(invalidId.status, 400);
      assert.equal((await invalidId.json()).code, 'VALIDATION_SCOPE_INVALID');

      const forbidden = await fetch(endpoint(outOfScope.runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(forbidden.status, 404);
      assert.equal((await forbidden.json()).code, 'RUN_NOT_FOUND');
      assert.equal(
        (await prisma.run.findUniqueOrThrow({ where: { id: outOfScope.runId } })).status,
        'QUEUED',
      );

      const terminalResponse = await fetch(endpoint(terminal.runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(terminalResponse.status, 409);
      assert.equal((await terminalResponse.json()).code, 'RUN_NOT_CANCELLABLE');
      assert.equal(
        await prisma.runEvent.count({
          where: { runId: terminal.runId, type: 'run.cancelled' },
        }),
        0,
      );

      const taskConflictResponse = await fetch(endpoint(conflictingTask.runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(taskConflictResponse.status, 409);
      assert.equal((await taskConflictResponse.json()).code, 'TASK_STATE_CONFLICT');
      assert.equal(
        (await prisma.run.findUniqueOrThrow({ where: { id: conflictingTask.runId } })).status,
        'RUNNING',
      );
    } finally {
      await app.close();
    }
  },
);
