import 'reflect-metadata';

import { Queue } from 'bullmq';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { RUN_DISPATCH_QUEUE, type RunDispatchMessage } from '@lucidity-runtime/contracts';

import { loadApiConfig } from './config.js';
import { ApiModule } from './http/api.module.js';
import { ApiProblemFilter } from './http/api-problem.filter.js';
import { FailClosedApiActorContextResolver } from './http/api-actor-context.js';
import {
  BullMqRunDispatchTransport,
  redisConnection,
} from './modules/outbox/bullmq-run-dispatch.transport.js';
import { OutboxPublisher } from './modules/outbox/outbox.publisher.js';

async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
  const readinessQueue = new Queue<RunDispatchMessage>(RUN_DISPATCH_QUEUE, {
    connection: redisConnection(config.redisUrl),
  });
  const transport = new BullMqRunDispatchTransport(prisma, config.redisUrl);
  const publisher = new OutboxPublisher(prisma, (event) => transport.publish(event));
  const app = await NestFactory.create(
    ApiModule.register({
      prisma,
      actorContextResolver: new FailClosedApiActorContextResolver(),
      queueReadiness: async () => {
        await readinessQueue.getJobCounts('waiting');
      },
    }),
  );
  app.useGlobalFilters(new ApiProblemFilter());

  let pollInProgress = false;
  let reconciliationInProgress = false;
  let currentPoll: Promise<void> | undefined;
  let currentReconciliation: Promise<void> | undefined;

  async function pollOutbox(): Promise<void> {
    if (pollInProgress) {
      return;
    }

    pollInProgress = true;
    try {
      const result = await publisher.pollOnce();
      if (result.polled > 0) {
        console.log(`published ${result.published} of ${result.polled} outbox events`);
      }
    } catch (error) {
      console.error('outbox publication failed', error);
    } finally {
      pollInProgress = false;
    }
  }

  async function reconcileRunDispatches(): Promise<void> {
    if (reconciliationInProgress) {
      return;
    }

    reconciliationInProgress = true;
    try {
      const result = await transport.reconcileQueuedRuns();
      if (result.enqueued > 0) {
        console.log(
          `reconciled ${result.enqueued} missing queued run dispatch(es) from ${result.scanned} run(s)`,
        );
      }
    } catch (error) {
      console.error('run dispatch reconciliation failed', error);
    } finally {
      reconciliationInProgress = false;
    }
  }

  await app.listen(config.apiPort, '0.0.0.0');
  console.log(`api listening on port ${config.apiPort}`);

  const pollTimer = setInterval(() => {
    if (!pollInProgress) {
      currentPoll = pollOutbox();
    }
  }, 1_000);
  const reconciliationTimer = setInterval(() => {
    if (!reconciliationInProgress) {
      currentReconciliation = reconcileRunDispatches();
    }
  }, 10_000);
  currentPoll = pollOutbox();
  currentReconciliation = reconcileRunDispatches();

  async function shutdown(): Promise<void> {
    clearInterval(pollTimer);
    clearInterval(reconciliationTimer);
    await app.close();
    await currentPoll;
    await currentReconciliation;
    await readinessQueue.close();
    await transport.close();
    await prisma.$disconnect();
  }

  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= shutdown().catch((error: unknown) => {
      console.error('api shutdown failed', error);
      process.exitCode = 1;
    });
  };

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

void bootstrap().catch((error: unknown) => {
  console.error('api startup failed', error);
  process.exitCode = 1;
});
