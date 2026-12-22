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
  'HTTP routes create a task and return scoped task/run details',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const otherWorkspaceId = randomUUID();
    const actorId = randomUUID();
    const actorContextResolver = {
      async resolve(_request, requestedWorkspaceId) {
        if (requestedWorkspaceId && requestedWorkspaceId !== workspaceId) {
          return { kind: 'forbidden' };
        }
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
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'HTTP route integration test' },
      });
      await prisma.workspace.createMany({
        data: [
          { id: workspaceId, tenantId, name: 'Authorized workspace' },
          { id: otherWorkspaceId, tenantId, name: 'Other workspace' },
        ],
      });

      const body = {
        workspaceId,
        agent: { id: randomUUID(), version: 'agent-1.0.0' },
        objective: 'Verify mounted task routes',
        placement: 'local',
        limits: {
          maxSteps: 20,
          maxToolCalls: 10,
          timeoutMs: 300_000,
          maxRetries: 2,
        },
        idempotencyKey: 'http-route-create-task',
      };
      const created = await fetch(`${baseUrl}/v1/tasks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.ok(createdBody.taskId);
      assert.ok(createdBody.runId);

      const taskResponse = await fetch(`${baseUrl}/v1/tasks/${createdBody.taskId}`);
      assert.equal(taskResponse.status, 200);
      const task = await taskResponse.json();
      assert.equal(task.id, createdBody.taskId);
      assert.equal(task.latestRunId, createdBody.runId);
      assert.equal(task.status, 'queued');

      const runResponse = await fetch(`${baseUrl}/v1/runs/${createdBody.runId}`);
      assert.equal(runResponse.status, 200);
      const run = await runResponse.json();
      assert.equal(run.id, createdBody.runId);
      assert.equal(run.taskId, createdBody.taskId);
      assert.equal(run.status, 'queued');
      assert.equal(JSON.stringify(run).includes('tenantId'), false);
      assert.equal(JSON.stringify(run).includes('workspaceId'), false);

      const forbidden = await fetch(`${baseUrl}/v1/tasks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...body,
          workspaceId: otherWorkspaceId,
          idempotencyKey: 'http-route-forbidden-workspace',
        }),
      });
      assert.equal(forbidden.status, 403);
      assert.equal((await forbidden.json()).code, 'SCOPE_FORBIDDEN');
      assert.equal(await prisma.task.count({ where: { tenantId } }), 1);
    } finally {
      await app.close();
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
    }
  },
);
