import { Queue } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import {
  isRunDispatchMessage,
  parseUuid,
  RUN_DISPATCH_QUEUE,
  runDispatchJobId,
  type RunDispatchMessage,
} from '@lucidity-runtime/contracts';
import type { OutboxEvent } from '@prisma/client';

export function redisConnection(redisUrl: string) {
  const url = new URL(redisUrl);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new TypeError('REDIS_URL must use the redis: or rediss: protocol');
  }

  const database = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  const port = url.port ? Number(url.port) : 6379;
  if (!url.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('REDIS_URL must contain a valid host and port');
  }
  if (!Number.isInteger(database) || database < 0) {
    throw new TypeError('REDIS_URL path must contain a non-negative database number');
  }

  return {
    host: url.hostname,
    port,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: database,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

export class BullMqRunDispatchTransport {
  private readonly queue: Queue<RunDispatchMessage>;

  constructor(
    private readonly prisma: PrismaClient,
    redisUrl: string,
  ) {
    this.queue = new Queue<RunDispatchMessage>(RUN_DISPATCH_QUEUE, {
      connection: redisConnection(redisUrl),
    });
    this.queue.on('error', (error) => {
      console.error('run dispatch queue error', error);
    });
  }

  async publish(event: OutboxEvent): Promise<void> {
    if (event.aggregateType !== 'run' || event.eventType !== 'run.queued') {
      throw new Error(
        `Unsupported dispatch outbox event: ${event.aggregateType}.${event.eventType}`,
      );
    }

    const run = await this.prisma.run.findFirst({
      where: { id: event.aggregateId, tenantId: event.tenantId },
      select: {
        id: true,
        workspaceId: true,
        attempt: true,
        status: true,
        dispatchGeneration: true,
        leaseRequestId: true,
      },
    });

    if (!run || !['QUEUED', 'PROVISIONING', 'RUNNING'].includes(run.status)) {
      return;
    }

    const message: RunDispatchMessage = {
      jobId: runDispatchJobId(parseUuid(run.id), run.dispatchGeneration),
      runId: parseUuid(run.id),
      workspaceId: parseUuid(run.workspaceId),
      attempt: run.attempt,
      dispatchGeneration: run.dispatchGeneration,
      leaseRequestId: parseUuid(run.leaseRequestId),
      schemaVersion: event.schemaVersion,
    };

    if (!isRunDispatchMessage(message)) {
      throw new TypeError(`Run ${run.id} cannot be encoded as a dispatch message`);
    }

    await this.queue.add('dispatch-run', message, {
      jobId: message.jobId,
      removeOnComplete: false,
      removeOnFail: false,
    });
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
