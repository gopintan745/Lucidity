import assert from 'node:assert/strict';
import test from 'node:test';

import { NestFactory } from '@nestjs/core';
import { ApiModule } from '../../dist/http/api.module.js';
import { FailClosedApiActorContextResolver } from '../../dist/http/api-actor-context.js';
import { ApiProblemFilter } from '../../dist/http/api-problem.filter.js';

const workspaceId = '00000000-0000-4000-8000-000000000001';
const tenantId = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000003';

async function startApi(actorContextResolver) {
  const app = await NestFactory.create(ApiModule.register({ prisma: {}, actorContextResolver }), {
    logger: false,
  });
  app.useGlobalFilters(new ApiProblemFilter());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  return { app, baseUrl: `http://127.0.0.1:${address.port}` };
}

function createTaskBody(overrides = {}) {
  return {
    workspaceId,
    agent: {
      id: '00000000-0000-4000-8000-000000000004',
      version: 'agent-1.0.0',
    },
    objective: 'Run the HTTP contract fixture',
    placement: 'local',
    idempotencyKey: 'http-routing-test-key',
    ...overrides,
  };
}

test('HTTP server preserves health and fails closed on task and run routes', async () => {
  const { app, baseUrl } = await startApi(new FailClosedApiActorContextResolver());
  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', service: 'api' });

    const task = await fetch(`${baseUrl}/v1/tasks/${workspaceId}`, {
      headers: {
        'x-tenant-id': tenantId,
        'x-actor-id': actorId,
        'x-workspace-id': workspaceId,
      },
    });
    assert.equal(task.status, 401);
    assert.equal(task.headers.get('content-type')?.startsWith('application/problem+json'), true);
    assert.equal((await task.json()).code, 'AUTHENTICATION_REQUIRED');

    const run = await fetch(`${baseUrl}/v1/runs/${workspaceId}`, {
      headers: {
        'x-tenant-id': tenantId,
        'x-actor-id': actorId,
        'x-workspace-id': workspaceId,
      },
    });
    assert.equal(run.status, 401);
    assert.equal((await run.json()).code, 'AUTHENTICATION_REQUIRED');

    const cancellation = await fetch(`${baseUrl}/v1/runs/${workspaceId}/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': tenantId,
        'x-actor-id': actorId,
        'x-workspace-id': workspaceId,
      },
      body: '{}',
    });
    assert.equal(cancellation.status, 401);
    assert.equal((await cancellation.json()).code, 'AUTHENTICATION_REQUIRED');

    const events = await fetch(`${baseUrl}/v1/runs/${workspaceId}/events`, {
      headers: {
        'x-tenant-id': tenantId,
        'x-actor-id': actorId,
        'x-workspace-id': workspaceId,
      },
    });
    assert.equal(events.status, 401);
    assert.equal((await events.json()).code, 'AUTHENTICATION_REQUIRED');

    const created = await fetch(`${baseUrl}/v1/tasks`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': tenantId,
        'x-actor-id': actorId,
        'x-workspace-id': workspaceId,
      },
      body: JSON.stringify(createTaskBody()),
    });
    assert.equal(created.status, 401);
    assert.equal((await created.json()).code, 'AUTHENTICATION_REQUIRED');
  } finally {
    await app.close();
  }
});

test('HTTP task routes return validation problems before accessing persistence', async () => {
  const resolver = {
    async resolve(_request, requestedWorkspaceId) {
      if (requestedWorkspaceId !== undefined) {
        assert.equal(requestedWorkspaceId, workspaceId);
      }
      return {
        kind: 'authorized',
        context: { tenantId, actorId, workspaceId },
      };
    },
  };
  const { app, baseUrl } = await startApi(resolver);
  try {
    const create = await fetch(`${baseUrl}/v1/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(createTaskBody({ placement: 'not-a-placement' })),
    });
    assert.equal(create.status, 400);
    assert.equal((await create.json()).code, 'VALIDATION_PLACEMENT_INVALID');

    const task = await fetch(`${baseUrl}/v1/tasks/not-a-uuid`);
    assert.equal(task.status, 400);
    assert.equal((await task.json()).code, 'VALIDATION_SCOPE_INVALID');

    const run = await fetch(`${baseUrl}/v1/runs/not-a-uuid`);
    assert.equal(run.status, 400);
    assert.equal((await run.json()).code, 'VALIDATION_SCOPE_INVALID');
  } finally {
    await app.close();
  }
});

test('HTTP task creation denies a resolver context for a different workspace', async () => {
  const resolver = {
    async resolve() {
      return {
        kind: 'authorized',
        context: {
          tenantId,
          actorId,
          workspaceId: '00000000-0000-4000-8000-000000000005',
        },
      };
    },
  };
  const { app, baseUrl } = await startApi(resolver);
  try {
    const response = await fetch(`${baseUrl}/v1/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(createTaskBody()),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'SCOPE_FORBIDDEN');
  } finally {
    await app.close();
  }
});
