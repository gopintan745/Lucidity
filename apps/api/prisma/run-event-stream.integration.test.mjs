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

async function readThroughEvent(reader, eventId) {
  const decoder = new TextDecoder();
  let text = '';
  const timeout = setTimeout(() => {
    void reader.cancel();
  }, 10_000);

  try {
    while (!text.includes(`id: ${eventId}\n`)) {
      const { value, done } = await reader.read();
      assert.equal(done, false, `SSE stream ended before event ${eventId}`);
      text += decoder.decode(value, { stream: true });
    }
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

function firstEventId(text) {
  return text.match(/^id: ([0-9a-f-]+)$/m)?.[1];
}

test(
  'GET run events resumes by event ID, pages replay, and streams new persisted events',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const actorId = randomUUID();
    const taskId = randomUUID();
    const runId = randomUUID();
    const otherRunId = randomUUID();
    const otherWorkspaceId = randomUUID();

    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, displayName: 'Run event stream test' },
    });
    await prisma.workspace.createMany({
      data: [
        { id: workspaceId, tenantId, name: 'Run event stream workspace' },
        { id: otherWorkspaceId, tenantId, name: 'Out-of-scope stream workspace' },
      ],
    });
    await prisma.task.create({
      data: {
        id: taskId,
        tenantId,
        workspaceId,
        createdBy: actorId,
        idempotencyKey: `run-event-stream-${runId}`,
        profileId: `${randomUUID()}:agent-1.0.0`,
        userMessage: 'Event stream fixture',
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
        policySnapshot: { version: 'event-stream-test-v1' },
      },
    });
    const otherTaskId = randomUUID();
    await prisma.task.create({
      data: {
        id: otherTaskId,
        tenantId,
        workspaceId: otherWorkspaceId,
        createdBy: actorId,
        idempotencyKey: `run-event-stream-${otherRunId}`,
        profileId: `${randomUUID()}:agent-1.0.0`,
        userMessage: 'Out-of-scope event stream fixture',
        placement: 'LOCAL',
      },
    });
    await prisma.run.create({
      data: {
        id: otherRunId,
        tenantId,
        workspaceId: otherWorkspaceId,
        taskId: otherTaskId,
        attempt: 1,
        placement: 'LOCAL',
        agentVersion: 'agent-1.0.0',
        policySnapshot: { version: 'event-stream-test-v1' },
      },
    });
    const outOfScopeEvent = await prisma.runEvent.create({
      data: {
        tenantId,
        workspaceId: otherWorkspaceId,
        runId: otherRunId,
        sequence: 1n,
        type: 'run.queued',
        schemaVersion: 1,
        occurredAt: new Date(),
        traceId: randomUUID(),
        data: { runId: otherRunId, taskId: otherTaskId },
      },
    });

    const events = Array.from({ length: 1_002 }, (_, index) => ({
      id: randomUUID(),
      tenantId,
      workspaceId,
      runId,
      sequence: BigInt(index + 1),
      type: index === 0 ? 'run.queued' : 'tool.completed',
      schemaVersion: 1,
      occurredAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
      traceId: randomUUID(),
      data: { index },
    }));
    await prisma.runEvent.createMany({ data: events });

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
    const baseUrl = `http://127.0.0.1:${address.port}/v1/runs/${runId}/events`;

    try {
      const resumed = await fetch(`${baseUrl}?after=${events[1].id}`, {
        headers: { 'last-event-id': events[0].id },
      });
      assert.equal(resumed.status, 200);
      assert.equal(resumed.headers.get('content-type')?.startsWith('text/event-stream'), true);
      const resumedReader = resumed.body.getReader();
      const replay = await readThroughEvent(resumedReader, events[1001].id);
      assert.equal(firstEventId(replay), events[1].id);
      assert.equal((replay.match(/^id: /gm) ?? []).length, 1_001);
      assert.equal(replay.includes(`id: ${events[0].id}\n`), false);
      assert.equal(replay.includes(`data: {"id":"${events[1].id}"`), true);
      await resumedReader.cancel();

      const queryResume = await fetch(`${baseUrl}?after=${events[999].id}`);
      const queryReader = queryResume.body.getReader();
      const queryReplay = await readThroughEvent(queryReader, events[1001].id);
      assert.equal(firstEventId(queryReplay), events[1000].id);
      assert.equal((queryReplay.match(/^id: /gm) ?? []).length, 2);
      await queryReader.cancel();

      const live = await fetch(`${baseUrl}?after=${events[1001].id}`);
      const liveReader = live.body.getReader();
      const liveEvent = {
        id: randomUUID(),
        tenantId,
        workspaceId,
        runId,
        sequence: 1_003n,
        type: 'run.completed',
        schemaVersion: 1,
        occurredAt: new Date(),
        traceId: randomUUID(),
        data: { result: 'complete' },
      };
      await prisma.runEvent.create({ data: liveEvent });
      const liveText = await readThroughEvent(liveReader, liveEvent.id);
      assert.equal(firstEventId(liveText), liveEvent.id);
      await liveReader.cancel();

      const invalid = await fetch(`${baseUrl}?after=bad-cursor`);
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).code, 'VALIDATION_EVENT_CURSOR_INVALID');

      const unknownCursor = await fetch(`${baseUrl}?after=${randomUUID()}`);
      assert.equal(unknownCursor.status, 400);
      assert.equal((await unknownCursor.json()).code, 'VALIDATION_EVENT_CURSOR_INVALID');

      const crossRunCursor = await fetch(`${baseUrl}?after=${outOfScopeEvent.id}`);
      assert.equal(crossRunCursor.status, 400);
      assert.equal((await crossRunCursor.json()).code, 'VALIDATION_EVENT_CURSOR_INVALID');

      const outsideRun = await fetch(
        `http://127.0.0.1:${address.port}/v1/runs/${otherRunId}/events`,
      );
      assert.equal(outsideRun.status, 404);
      assert.equal((await outsideRun.json()).code, 'RUN_NOT_FOUND');

      const invalidRun = await fetch(`http://127.0.0.1:${address.port}/v1/runs/not-a-uuid/events`);
      assert.equal(invalidRun.status, 400);
      assert.equal((await invalidRun.json()).code, 'VALIDATION_SCOPE_INVALID');
    } finally {
      await app.close();
    }
  },
);
