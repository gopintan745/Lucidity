import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { RUN_DISPATCH_QUEUE, runDispatchJobId } from '@lucidity-runtime/contracts';
import { BullMqRunDispatchTransport } from '../dist/modules/outbox/bullmq-run-dispatch.transport.js';
import { OutboxPublisher } from '../dist/modules/outbox/outbox.publisher.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'outbox publication enqueues one stable BullMQ job before marking the event published',
  { skip: !process.env.DATABASE_URL || !process.env.REDIS_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const taskId = randomUUID();
    const runId = randomUUID();
    const eventId = randomUUID();
    const queue = new Queue(RUN_DISPATCH_QUEUE, {
      connection: redisConnection(process.env.REDIS_URL),
    });
    const transport = new BullMqRunDispatchTransport(prisma, process.env.REDIS_URL);
    let jobId;

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'BullMQ publisher test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'BullMQ publisher workspace' },
      });
      await prisma.task.create({
        data: {
          id: taskId,
          tenantId,
          workspaceId,
          createdBy: randomUUID(),
          profileId: 'test',
          userMessage: 'publish this run',
          placement: 'LOCAL',
        },
      });
      const run = await prisma.run.create({
        data: {
          id: runId,
          tenantId,
          workspaceId,
          taskId,
          attempt: 1,
          placement: 'LOCAL',
          agentVersion: 'agent-1',
          policySnapshot: { version: 'policy-1', rules: {} },
        },
      });
      const event = await prisma.outboxEvent.create({
        data: {
          id: eventId,
          tenantId,
          aggregateType: 'run',
          aggregateId: runId,
          aggregateSequence: 1n,
          eventType: 'run.queued',
          schemaVersion: 1,
          payload: { runId },
        },
      });
      jobId = runDispatchJobId(runId, run.dispatchGeneration);

      const publisher = new OutboxPublisher(prisma, (outboxEvent) =>
        transport.publish(outboxEvent),
      );
      assert.deepEqual(await publisher.pollOnce(), { polled: 1, published: 1 });

      const queuedJob = await queue.getJob(jobId);
      assert.ok(queuedJob);
      assert.deepEqual(queuedJob.data, {
        jobId,
        runId,
        workspaceId,
        attempt: 1,
        dispatchGeneration: 1,
        leaseRequestId: run.leaseRequestId,
        schemaVersion: 1,
      });
      assert.ok(
        (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).publishedAt,
      );

      await transport.publish(event);
      assert.equal(await queue.getJob(jobId).then(Boolean), true);
    } finally {
      if (jobId) {
        const job = await queue.getJob(jobId);
        if (job) {
          await job.remove();
        }
      }
      await transport.close();
      await queue.close();
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.workerLease.deleteMany({ where: { tenantId } });
      await prisma.run.deleteMany({ where: { tenantId } });
      await prisma.task.deleteMany({ where: { tenantId } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
  },
);

function redisConnection(redisUrl) {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
