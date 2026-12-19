import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { PrismaClient } from '@prisma/client';
import { isUuid } from '@lucidity-runtime/contracts';

import { createRunDispatchConsumer, type RunDispatchHandler } from './run-dispatch.consumer.js';
import { RunLeaseRepository } from './run-lease.repository.js';

function requiredValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function positiveInteger(name: string, defaultValue: number): number {
  const value = Number(process.env[name] ?? defaultValue);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive safe integer`);
  }
  return value;
}

async function loadHandler(): Promise<RunDispatchHandler> {
  const modulePath = resolve(requiredValue('WORKER_HANDLER_MODULE'));
  const handlerModule: unknown = await import(pathToFileURL(modulePath).href);
  if (
    typeof handlerModule !== 'object' ||
    handlerModule === null ||
    typeof (handlerModule as { handleRunDispatch?: unknown }).handleRunDispatch !== 'function'
  ) {
    throw new TypeError('WORKER_HANDLER_MODULE must export handleRunDispatch(message, lease)');
  }
  return (handlerModule as { handleRunDispatch: RunDispatchHandler }).handleRunDispatch;
}

async function main(): Promise<void> {
  const databaseUrl = requiredValue('DATABASE_URL');
  const redisUrl = requiredValue('REDIS_URL');
  const workerId = process.env.WORKER_ID?.trim() || randomUUID();
  if (!isUuid(workerId)) {
    throw new TypeError('WORKER_ID must be a UUID');
  }

  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  const consumer = createRunDispatchConsumer({
    redisUrl,
    workerId,
    leaseDurationMs: positiveInteger('WORKER_LEASE_DURATION_MS', 60_000),
    concurrency: positiveInteger('WORKER_CONCURRENCY', 1),
    repository: new RunLeaseRepository(prisma),
    handler: await loadHandler(),
  });
  consumer.worker.on('error', (error) => {
    console.error('run dispatch worker error', error);
  });
  await consumer.worker.waitUntilReady();
  console.log(`run dispatch worker ${workerId} is ready`);

  let stopping: Promise<void> | undefined;
  const shutdown = () => {
    stopping ??= (async () => {
      await consumer.close();
      await prisma.$disconnect();
    })();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error: unknown) => {
    console.error('worker startup failed', error);
    process.exitCode = 1;
  });
}
