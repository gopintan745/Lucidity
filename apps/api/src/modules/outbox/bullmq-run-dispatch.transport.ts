import { Queue } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import {
  isRunDispatchMessage,
  parseUuid,
  RUN_DISPATCH_QUEUE,
  runDispatchJobId,
  type RunDispatchMessage,
} from '@lucidity-runtime/contracts';
import type { Run } from '@prisma/client';
import type { OutboxEvent } from '@prisma/client';

export interface RunDispatchReconciliationResult {
  readonly scanned: number;
  readonly enqueued: number;
  readonly alreadyPresent: number;
}

type DispatchableRun = Pick<
  Run,
  'id' | 'workspaceId' | 'attempt' | 'dispatchGeneration' | 'leaseRequestId'
>;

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
  private reconciliationCursor: { readonly createdAt: Date; readonly id: string } | undefined;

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

    if (!run) {
      throw new Error(
        `Run dispatch outbox event ${event.id} references missing run ${event.aggregateId}`,
      );
    }

    if (!['QUEUED', 'PROVISIONING', 'RUNNING'].includes(run.status)) {
      return;
    }

    await this.enqueueRun(run, event.schemaVersion);
  }

  async reconcileQueuedRuns(batchSize = 50): Promise<RunDispatchReconciliationResult> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new RangeError('batchSize must be an integer between 1 and 100');
    }

    const runs = await this.prisma.run.findMany({
      where: {
        status: 'QUEUED',
        workerLeases: { none: {} },
        ...(this.reconciliationCursor
          ? {
              OR: [
                { createdAt: { gt: this.reconciliationCursor.createdAt } },
                {
                  createdAt: this.reconciliationCursor.createdAt,
                  id: { gt: this.reconciliationCursor.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: batchSize,
      select: {
        id: true,
        createdAt: true,
        workspaceId: true,
        attempt: true,
        dispatchGeneration: true,
        leaseRequestId: true,
      },
    });
    const lastRun = runs.at(-1);
    this.reconciliationCursor =
      runs.length === batchSize && lastRun
        ? { createdAt: lastRun.createdAt, id: lastRun.id }
        : undefined;

    let enqueued = 0;
    let alreadyPresent = 0;
    const failures: Error[] = [];

    for (const run of runs) {
      try {
        const intent = await this.prisma.outboxEvent.findFirst({
          where: {
            aggregateType: 'run',
            aggregateId: run.id,
            eventType: 'run.queued',
          },
          orderBy: { aggregateSequence: 'desc' },
          select: { schemaVersion: true },
        });
        if (!intent) {
          throw new Error(`Queued run ${run.id} has no durable run.queued outbox intent`);
        }

        const message = this.messageForRun(run, intent.schemaVersion);
        if (await this.queue.getJob(message.jobId)) {
          alreadyPresent += 1;
          continue;
        }

        await this.enqueueMessage(message);
        enqueued += 1;
      } catch (error) {
        failures.push(
          error instanceof Error
            ? error
            : new Error(`Run dispatch reconciliation failed: ${error}`),
        );
      }
    }

    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `Failed to reconcile ${failures.length} queued run dispatch(es)`,
      );
    }

    return { scanned: runs.length, enqueued, alreadyPresent };
  }

  private async enqueueRun(run: DispatchableRun, schemaVersion: number): Promise<void> {
    await this.enqueueMessage(this.messageForRun(run, schemaVersion));
  }

  private messageForRun(run: DispatchableRun, schemaVersion: number): RunDispatchMessage {
    const message: RunDispatchMessage = {
      jobId: runDispatchJobId(parseUuid(run.id), run.dispatchGeneration),
      runId: parseUuid(run.id),
      workspaceId: parseUuid(run.workspaceId),
      attempt: run.attempt,
      dispatchGeneration: run.dispatchGeneration,
      leaseRequestId: parseUuid(run.leaseRequestId),
      schemaVersion,
    };

    if (!isRunDispatchMessage(message)) {
      throw new TypeError(`Run ${run.id} cannot be encoded as a dispatch message`);
    }

    return message;
  }

  private enqueueMessage(message: RunDispatchMessage): Promise<unknown> {
    return this.queue.add('dispatch-run', message, {
      jobId: message.jobId,
      removeOnComplete: false,
      removeOnFail: false,
    });
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
