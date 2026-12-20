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
    const concurrentTransport = new BullMqRunDispatchTransport(prisma, process.env.REDIS_URL);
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

      const retainedJob = await queue.getJob(jobId);
      await retainedJob.remove();
      await Promise.all([
        transport.reconcileQueuedRuns(),
        concurrentTransport.reconcileQueuedRuns(),
      ]);
      const matchingWaitingJobs = (await queue.getJobs(['waiting'], 0, -1)).filter(
        (job) => job.id === jobId,
      );
      assert.equal(matchingWaitingJobs.length, 1);
      assert.deepEqual(await transport.reconcileQueuedRuns(), {
        scanned: 1,
        enqueued: 0,
        alreadyPresent: 1,
      });

      const rebuiltJob = await queue.getJob(jobId);
      await rebuiltJob.remove();
      const lease = await prisma.workerLease.create({
        data: {
          tenantId,
          workspaceId,
          runId,
          workerId: randomUUID(),
          leaseRequestId: run.leaseRequestId,
          dispatchGeneration: run.dispatchGeneration,
          fencingToken: 1n,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      assert.deepEqual(await transport.reconcileQueuedRuns(), {
        scanned: 0,
        enqueued: 0,
        alreadyPresent: 0,
      });
      await prisma.workerLease.update({
        where: { id: lease.id },
        data: {
          releasedAt: new Date(),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });
      assert.deepEqual(await transport.reconcileQueuedRuns(), {
        scanned: 0,
        enqueued: 0,
        alreadyPresent: 0,
      });
      assert.equal(Boolean(await queue.getJob(jobId)), false);
    } finally {
      if (jobId) {
        const job = await queue.getJob(jobId);
        if (job) {
          await job.remove();
        }
      }
      await transport.close();
      await concurrentTransport.close();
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

test(
  'reconciliation reports a missing intent and continues repairing other queued runs',
  { skip: !process.env.DATABASE_URL || !process.env.REDIS_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const taskId = randomUUID();
    const validTaskId = randomUUID();
    const missingIntentRunId = randomUUID();
    const validRunId = randomUUID();
    const queue = new Queue(RUN_DISPATCH_QUEUE, {
      connection: redisConnection(process.env.REDIS_URL),
    });
    const transport = new BullMqRunDispatchTransport(prisma, process.env.REDIS_URL);
    let validJobId;

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Missing dispatch intent test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'Missing dispatch intent workspace' },
      });
      await prisma.task.create({
        data: {
          id: taskId,
          tenantId,
          workspaceId,
          createdBy: randomUUID(),
          profileId: 'test',
          userMessage: 'reconcile queued runs',
          placement: 'LOCAL',
        },
      });
      await prisma.task.create({
        data: {
          id: validTaskId,
          tenantId,
          workspaceId,
          createdBy: randomUUID(),
          profileId: 'test',
          userMessage: 'reconcile another run',
          placement: 'LOCAL',
        },
      });
      const missingIntentRun = await prisma.run.create({
        data: {
          id: missingIntentRunId,
          tenantId,
          workspaceId,
          taskId,
          attempt: 1,
          placement: 'LOCAL',
          agentVersion: 'agent-1',
          policySnapshot: { version: 'policy-1', rules: {} },
        },
      });
      const validRun = await prisma.run.create({
        data: {
          id: validRunId,
          tenantId,
          workspaceId,
          taskId: validTaskId,
          attempt: 2,
          placement: 'LOCAL',
          agentVersion: 'agent-1',
          policySnapshot: { version: 'policy-1', rules: {} },
        },
      });
      await prisma.outboxEvent.create({
        data: {
          tenantId,
          aggregateType: 'run',
          aggregateId: validRun.id,
          aggregateSequence: 1n,
          eventType: 'run.queued',
          schemaVersion: 1,
          payload: { runId: validRun.id },
        },
      });
      validJobId = runDispatchJobId(validRun.id, validRun.dispatchGeneration);

      await assert.rejects(transport.reconcileQueuedRuns(), (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(error.message, /Failed to reconcile 1 queued run dispatch/);
        return true;
      });

      assert.ok(await queue.getJob(validJobId));
      const unchangedRun = await prisma.run.findUniqueOrThrow({
        where: { id: missingIntentRun.id },
      });
      assert.equal(unchangedRun.status, 'QUEUED');
      assert.equal(unchangedRun.dispatchGeneration, 1);
      assert.equal(unchangedRun.fencingToken, 0n);
    } finally {
      if (validJobId) {
        const job = await queue.getJob(validJobId);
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

test(
  'publisher leaves an orphan run intent unpublished and surfaces the integrity error',
  { skip: !process.env.DATABASE_URL || !process.env.REDIS_URL },
  async () => {
    const tenantId = randomUUID();
    const eventId = randomUUID();
    const transport = new BullMqRunDispatchTransport(prisma, process.env.REDIS_URL);
    const publisher = new OutboxPublisher(prisma, (event) => transport.publish(event));

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Orphan run intent test' },
      });
      await prisma.outboxEvent.create({
        data: {
          id: eventId,
          tenantId,
          aggregateType: 'run',
          aggregateId: randomUUID(),
          aggregateSequence: 1n,
          eventType: 'run.queued',
          schemaVersion: 1,
          payload: {},
        },
      });

      await assert.rejects(publisher.pollOnce(), /references missing run/);
      const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
      assert.equal(event.publishedAt, null);
      assert.equal(event.attempts, 1);
      assert.equal(event.lastError, 'publish failed');
    } finally {
      await transport.close();
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
  },
);

test(
  'bounded reconciliation advances across queued runs without starving later pages',
  { skip: !process.env.DATABASE_URL || !process.env.REDIS_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const queue = new Queue(RUN_DISPATCH_QUEUE, {
      connection: redisConnection(process.env.REDIS_URL),
    });
    const transport = new BullMqRunDispatchTransport(prisma, process.env.REDIS_URL);
    const jobIds = [];

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Bounded reconciliation test' },
      });
      await prisma.workspace.create({
        data: { id: workspaceId, tenantId, name: 'Bounded reconciliation workspace' },
      });
      for (let index = 0; index < 3; index += 1) {
        const task = await prisma.task.create({
          data: {
            tenantId,
            workspaceId,
            createdBy: randomUUID(),
            profileId: 'test',
            userMessage: `reconcile page ${index}`,
            placement: 'LOCAL',
          },
        });
        const run = await prisma.run.create({
          data: {
            tenantId,
            workspaceId,
            taskId: task.id,
            attempt: 1,
            placement: 'LOCAL',
            agentVersion: 'agent-1',
            policySnapshot: { version: 'policy-1', rules: {} },
          },
        });
        await prisma.outboxEvent.create({
          data: {
            tenantId,
            aggregateType: 'run',
            aggregateId: run.id,
            aggregateSequence: 1n,
            eventType: 'run.queued',
            schemaVersion: 1,
            payload: { runId: run.id },
          },
        });
        jobIds.push(runDispatchJobId(run.id, run.dispatchGeneration));
      }

      assert.deepEqual(await transport.reconcileQueuedRuns(2), {
        scanned: 2,
        enqueued: 2,
        alreadyPresent: 0,
      });
      assert.deepEqual(await transport.reconcileQueuedRuns(2), {
        scanned: 1,
        enqueued: 1,
        alreadyPresent: 0,
      });
      for (const jobId of jobIds) {
        assert.ok(await queue.getJob(jobId));
      }
      assert.deepEqual(await transport.reconcileQueuedRuns(2), {
        scanned: 2,
        enqueued: 0,
        alreadyPresent: 2,
      });
    } finally {
      for (const jobId of jobIds) {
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
