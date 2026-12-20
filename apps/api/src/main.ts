import { createServer } from 'node:http';
import { PrismaClient } from '@prisma/client';

import { loadApiConfig } from './config.js';
import { BullMqRunDispatchTransport } from './modules/outbox/bullmq-run-dispatch.transport.js';
import { OutboxPublisher } from './modules/outbox/outbox.publisher.js';

const config = loadApiConfig();
const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
const transport = new BullMqRunDispatchTransport(prisma, config.redisUrl);
const publisher = new OutboxPublisher(prisma, (event) => transport.publish(event));
let pollInProgress = false;
let reconciliationInProgress = false;
let currentPoll: Promise<void> | undefined;
let currentReconciliation: Promise<void> | undefined;

const server = createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok', service: 'api' }));
    return;
  }

  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'not_found' }));
});

server.listen(config.apiPort, '0.0.0.0', () => {
  console.log(`api placeholder listening on port ${config.apiPort}`);
});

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

const pollTimer = setInterval(() => {
  if (!pollInProgress) {
    currentPoll = pollOutbox();
  }
}, 1_000);
currentPoll = pollOutbox();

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

const reconciliationTimer = setInterval(() => {
  if (!reconciliationInProgress) {
    currentReconciliation = reconcileRunDispatches();
  }
}, 10_000);
currentReconciliation = reconcileRunDispatches();

async function shutdown(): Promise<void> {
  clearInterval(pollTimer);
  clearInterval(reconciliationTimer);
  server.close();
  await currentPoll;
  await currentReconciliation;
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
