import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { RUN_DISPATCH_QUEUE, runDispatchJobId } from '@lucidity-runtime/contracts';
import { createRunDispatchConsumer } from '../dist/run-dispatch.consumer.js';
import { redisConnection } from '../dist/redis-connection.js';
import { RunLeaseRepository } from '../dist/run-lease.repository.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'consumer invokes its handler only after one durable lease claim',
  { skip: !process.env.DATABASE_URL || !process.env.REDIS_URL },
  async () => {
    const fixture = await createRunFixture();
    const repository = new RunLeaseRepository(prisma);
    const workerId = randomUUID();
    const message = dispatchMessage(fixture.run);
    const queue = new Queue(RUN_DISPATCH_QUEUE, {
      connection: redisConnection(process.env.REDIS_URL),
    });
    const handledLeases = [];
    let handlerStarted;
    let resumeHandler;
    const handlerStartedPromise = new Promise((resolve) => {
      handlerStarted = resolve;
    });
    const handlerGate = new Promise((resolve) => {
      resumeHandler = resolve;
    });
    const consumer = createRunDispatchConsumer({
      redisUrl: process.env.REDIS_URL,
      workerId,
      leaseDurationMs: 1_200,
      repository,
      handler: async (receivedMessage, lease, signal) => {
        assert.deepEqual(receivedMessage, message);
        assert.equal(signal.aborted, false);
        handledLeases.push(lease);
        assert.equal(await repository.isLeaseCurrent(lease), true);
        handlerStarted();
        await handlerGate;
      },
    });

    try {
      await consumer.worker.waitUntilReady();
      const completed = waitForCompleted(consumer.worker, message.jobId);
      await queue.add('dispatch-run', message, { jobId: message.jobId });
      await handlerStartedPromise;
      await new Promise((resolve) => setTimeout(resolve, 1_600));

      assert.equal(
        (await repository.claimDispatch(message, randomUUID(), 60_000)).status,
        'active',
      );
      resumeHandler();
      await completed;

      assert.equal(handledLeases.length, 1);
      assert.equal(handledLeases[0].fencingToken, 1);
      assert.equal(await repository.isLeaseCurrent(handledLeases[0]), false);
      assert.equal(
        (await repository.claimDispatch(message, randomUUID(), 60_000)).status,
        'duplicate',
      );
      assert.equal(await prisma.workerLease.count({ where: { runId: fixture.run.id } }), 1);
      assert.ok(
        (await prisma.workerLease.findFirstOrThrow({ where: { runId: fixture.run.id } }))
          .releasedAt,
      );
    } finally {
      resumeHandler();
      await consumer.close();
      const job = await queue.getJob(message.jobId);
      if (job) {
        await job.remove();
      }
      await queue.close();
      await fixture.remove();
    }
  },
);

test(
  'concurrent deliveries create exactly one lease for a dispatch generation',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const fixture = await createRunFixture();
    const repository = new RunLeaseRepository(prisma);
    const message = dispatchMessage(fixture.run);

    try {
      const results = await Promise.all([
        repository.claimDispatch(message, randomUUID(), 60_000),
        repository.claimDispatch(message, randomUUID(), 60_000),
      ]);

      assert.deepEqual(results.map((result) => result.status).sort(), ['active', 'claimed']);
      assert.equal(
        await prisma.workerLease.count({ where: { runId: fixture.run.id, releasedAt: null } }),
        1,
      );
    } finally {
      await fixture.remove();
    }
  },
);

test(
  'expired leases advance generation and fencing before a new claim',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const fixture = await createRunFixture();
    const repository = new RunLeaseRepository(prisma);
    const firstMessage = dispatchMessage(fixture.run);

    try {
      const firstClaim = await repository.claimDispatch(firstMessage, randomUUID(), 60_000);
      assert.equal(firstClaim.status, 'claimed');
      if (firstClaim.status !== 'claimed') {
        return;
      }

      await prisma.$executeRaw`
        UPDATE worker_leases
        SET expires_at = clock_timestamp() - INTERVAL '1 second'
        WHERE id = ${firstClaim.lease.leaseId}::uuid
      `;
      assert.equal(await repository.isLeaseCurrent(firstClaim.lease), false);

      const reclaimed = await repository.claimDispatch(firstMessage, randomUUID(), 60_000);
      assert.equal(reclaimed.status, 'rescheduled');
      if (reclaimed.status !== 'rescheduled') {
        return;
      }
      assert.equal(reclaimed.message.dispatchGeneration, 2);
      assert.equal(reclaimed.message.jobId, runDispatchJobId(fixture.run.id, 2));

      const secondClaim = await repository.claimDispatch(reclaimed.message, randomUUID(), 60_000);
      assert.equal(secondClaim.status, 'claimed');
      if (secondClaim.status !== 'claimed') {
        return;
      }
      assert.equal(secondClaim.lease.fencingToken, 2);
      assert.equal(await repository.isLeaseCurrent(firstClaim.lease), false);
      assert.equal(await repository.isLeaseCurrent(secondClaim.lease), true);
      assert.equal(
        (await repository.claimDispatch(firstMessage, randomUUID(), 60_000)).status,
        'rescheduled',
      );
      assert.equal(
        (await prisma.run.findUniqueOrThrow({ where: { id: fixture.run.id } })).dispatchGeneration,
        2,
      );

      await prisma.run.update({
        where: { id: fixture.run.id },
        data: { status: 'SUCCEEDED' },
      });
      assert.equal(
        (await repository.claimDispatch(reclaimed.message, randomUUID(), 60_000)).status,
        'ineligible',
      );
    } finally {
      await fixture.remove();
    }
  },
);

async function createRunFixture() {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const taskId = randomUUID();
  const runId = randomUUID();

  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, displayName: 'Worker lease integration test' },
  });
  await prisma.workspace.create({
    data: { id: workspaceId, tenantId, name: 'Worker lease integration workspace' },
  });
  await prisma.task.create({
    data: {
      id: taskId,
      tenantId,
      workspaceId,
      createdBy: randomUUID(),
      profileId: 'test',
      userMessage: 'claim this run',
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

  return {
    run,
    async remove() {
      await prisma.workerLease.deleteMany({ where: { tenantId } });
      await prisma.run.deleteMany({ where: { tenantId } });
      await prisma.task.deleteMany({ where: { tenantId } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    },
  };
}

function dispatchMessage(run) {
  return {
    jobId: runDispatchJobId(run.id, run.dispatchGeneration),
    runId: run.id,
    workspaceId: run.workspaceId,
    attempt: run.attempt,
    dispatchGeneration: run.dispatchGeneration,
    leaseRequestId: run.leaseRequestId,
    schemaVersion: 1,
  };
}

function waitForCompleted(worker, jobId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      worker.off('completed', onCompleted);
      worker.off('failed', onFailed);
      reject(new Error(`Timed out waiting for BullMQ job ${jobId}`));
    }, 10_000);

    const onCompleted = (job) => {
      if (job.id === jobId) {
        clearTimeout(timeout);
        worker.off('failed', onFailed);
        resolve();
      }
    };
    const onFailed = (job, error) => {
      if (job?.id === jobId) {
        clearTimeout(timeout);
        worker.off('completed', onCompleted);
        reject(error);
      }
    };
    worker.on('completed', onCompleted);
    worker.on('failed', onFailed);
  });
}
