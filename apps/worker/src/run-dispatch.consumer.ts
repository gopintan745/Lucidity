import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Job } from 'bullmq';
import {
  isRunDispatchMessage,
  RUN_DISPATCH_QUEUE,
  runDispatchJobId,
  type RunDispatchMessage,
  type WorkerLease,
} from '@lucidity-runtime/contracts';

import { RunLeaseRepository } from './run-lease.repository.js';
import { redisConnection } from './redis-connection.js';

export type RunDispatchHandler = (
  message: RunDispatchMessage,
  lease: WorkerLease,
  signal: AbortSignal,
) => Promise<void>;

export interface RunDispatchConsumerOptions {
  readonly redisUrl: string;
  readonly workerId: string;
  readonly leaseDurationMs: number;
  readonly concurrency?: number;
  readonly repository: RunLeaseRepository;
  readonly handler: RunDispatchHandler;
}

export function createRunDispatchConsumer(options: RunDispatchConsumerOptions): {
  readonly worker: Worker<RunDispatchMessage>;
  close(): Promise<void>;
} {
  const connection = redisConnection(options.redisUrl);
  const queue = new Queue<RunDispatchMessage>(RUN_DISPATCH_QUEUE, { connection });
  const worker = new Worker<RunDispatchMessage>(
    RUN_DISPATCH_QUEUE,
    async (job: Job<RunDispatchMessage>) => {
      const message: unknown = job.data;
      if (
        !isRunDispatchMessage(message) ||
        message.jobId !== job.id ||
        message.jobId !== runDispatchJobId(message.runId, message.dispatchGeneration)
      ) {
        throw new UnrecoverableError('Invalid or unstable run dispatch message');
      }

      const claim = await options.repository.claimDispatch(
        message,
        options.workerId,
        options.leaseDurationMs,
      );
      if (claim.status === 'rescheduled') {
        await queue.add('dispatch-run', claim.message, {
          jobId: claim.message.jobId,
          removeOnComplete: false,
          removeOnFail: false,
        });
        return { status: 'rescheduled' };
      }

      if (claim.status !== 'claimed') {
        return { status: claim.status };
      }

      const controller = new AbortController();
      let heartbeatFailed = false;
      let heartbeatError: unknown;
      let heartbeatInFlight: Promise<void> | undefined;
      const heartbeatTimer = setInterval(
        () => {
          if (heartbeatInFlight || controller.signal.aborted) {
            return;
          }

          heartbeatInFlight = options.repository
            .renewLease(claim.lease, options.leaseDurationMs)
            .then((renewed) => {
              if (!renewed) {
                throw new Error(`Worker lease ${claim.lease.leaseId} could not be renewed`);
              }
            })
            .catch((error: unknown) => {
              heartbeatFailed = true;
              heartbeatError = error;
              controller.abort(error);
            })
            .finally(() => {
              heartbeatInFlight = undefined;
            });
        },
        Math.max(1, Math.floor(options.leaseDurationMs / 3)),
      );

      try {
        await options.handler(message, claim.lease, controller.signal);
        clearInterval(heartbeatTimer);
        if (heartbeatInFlight) {
          await heartbeatInFlight;
        }
        if (heartbeatFailed) {
          throw heartbeatError;
        }
        if (!(await options.repository.releaseLease(claim.lease))) {
          throw new Error(`Worker lease ${claim.lease.leaseId} was lost before handler completion`);
        }
      } finally {
        clearInterval(heartbeatTimer);
        controller.abort();
        if (heartbeatInFlight) {
          await heartbeatInFlight;
        }
      }
      return { status: 'handled' };
    },
    {
      connection,
      concurrency: options.concurrency ?? 1,
      maxStalledCount: 1,
    },
  );

  return {
    worker,
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
