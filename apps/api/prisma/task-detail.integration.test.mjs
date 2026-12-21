import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import { handleGetRunHttp, handleGetTaskHttp } from '../dist/modules/tasks/task-detail.http.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'GET task/run detail returns scoped public status and excludes internals',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const otherWorkspaceId = randomUUID();
    const actorId = randomUUID();
    const taskId = randomUUID();
    const runId = randomUUID();

    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, displayName: 'Task detail integration test' },
    });
    await prisma.workspace.create({
      data: { id: workspaceId, tenantId, name: 'Task detail workspace' },
    });
    await prisma.workspace.create({
      data: { id: otherWorkspaceId, tenantId, name: 'Other task detail workspace' },
    });
    await prisma.task.create({
      data: {
        id: taskId,
        tenantId,
        workspaceId,
        createdBy: actorId,
        idempotencyKey: 'task-detail-secret-key',
        profileId: `${randomUUID()}:agent-1.0.0`,
        userMessage: 'Public task objective',
        placement: 'LOCAL',
      },
    });
    await prisma.run.create({
      data: {
        id: runId,
        tenantId,
        workspaceId,
        taskId,
        attempt: 1,
        placement: 'LOCAL',
        agentVersion: 'agent-1.0.0',
        policySnapshot: {
          version: 'policy-stub-v1',
          rules: {
            secret: 'never-return-this',
            objectKey: 'tenant/private/object-key',
          },
        },
      },
    });

    const taskResult = await handleGetTaskHttp(prisma, {
      tenantId,
      actorId,
      workspaceId,
      taskId,
    });
    assert.equal(taskResult.status, 200);
    assert.equal(taskResult.body.id, taskId);
    assert.equal(taskResult.body.ownerId, actorId);
    assert.equal(taskResult.body.objective, 'Public task objective');
    assert.equal(taskResult.body.latestRunId, runId);
    assert.equal(taskResult.body.runs.length, 1);
    assert.equal(taskResult.body.runs[0].status, 'queued');
    assert.equal(taskResult.body.runs[0].policyVersion, 'policy-stub-v1');

    const taskJson = JSON.stringify(taskResult.body);
    assert.equal(taskJson.includes('never-return-this'), false);
    assert.equal(taskJson.includes('tenant/private/object-key'), false);
    assert.equal(taskJson.includes('idempotencyKey'), false);
    assert.equal(taskJson.includes('tenantId'), false);
    assert.equal(taskJson.includes('workspaceId'), false);

    const runResult = await handleGetRunHttp(prisma, {
      tenantId,
      actorId,
      workspaceId,
      runId,
    });
    assert.equal(runResult.status, 200);
    assert.equal(runResult.body.id, runId);
    assert.equal(runResult.body.taskId, taskId);
    assert.equal(runResult.body.status, 'queued');
    assert.equal(runResult.body.policyVersion, 'policy-stub-v1');
    const runJson = JSON.stringify(runResult.body);
    assert.equal(runJson.includes('never-return-this'), false);
    assert.equal(runJson.includes('tenant/private/object-key'), false);
    assert.equal(runJson.includes('leaseRequestId'), false);
    assert.equal(runJson.includes('fencingToken'), false);

    const invalidTaskId = await handleGetTaskHttp(prisma, {
      tenantId,
      actorId,
      workspaceId,
      taskId: 'not-a-uuid',
    });
    assert.equal(invalidTaskId.status, 400);
    assert.equal(invalidTaskId.body.code, 'VALIDATION_SCOPE_INVALID');

    const missingTask = await handleGetTaskHttp(prisma, {
      tenantId,
      actorId,
      workspaceId: otherWorkspaceId,
      taskId,
    });
    assert.equal(missingTask.status, 404);
    assert.equal(missingTask.body.code, 'TASK_NOT_FOUND');

    const missingRun = await handleGetRunHttp(prisma, {
      tenantId,
      actorId,
      workspaceId: otherWorkspaceId,
      runId,
    });
    assert.equal(missingRun.status, 404);
    assert.equal(missingRun.body.code, 'RUN_NOT_FOUND');
  },
);
