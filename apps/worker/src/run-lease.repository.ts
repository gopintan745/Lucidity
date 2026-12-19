import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import {
  parseUuid,
  parseUtcTimestamp,
  runDispatchJobId,
  type RunDispatchMessage,
  type WorkerLease,
} from '@lucidity-runtime/contracts';

type ClaimResult =
  | { readonly status: 'claimed'; readonly lease: WorkerLease }
  | { readonly status: 'active' | 'duplicate' | 'ineligible' | 'stale' }
  | { readonly status: 'rescheduled'; readonly message: RunDispatchMessage };

interface LockedRun {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly taskId: string;
  readonly attempt: number;
  readonly status: 'queued' | 'provisioning' | 'running' | string;
  readonly dispatchGeneration: number;
  readonly fencingToken: bigint;
  readonly leaseRequestId: string;
}

export class RunLeaseRepository {
  constructor(private readonly prisma: PrismaClient) {}

  claimDispatch(
    message: RunDispatchMessage,
    workerId: string,
    leaseDurationMs: number,
  ): Promise<ClaimResult> {
    if (!Number.isInteger(leaseDurationMs) || leaseDurationMs < 1) {
      throw new RangeError('leaseDurationMs must be a positive integer');
    }

    return this.prisma.$transaction(async (transaction) => {
      const runs = await transaction.$queryRaw<LockedRun[]>`
        SELECT
          id,
          tenant_id AS "tenantId",
          workspace_id AS "workspaceId",
          task_id AS "taskId",
          attempt,
          status::text AS status,
          dispatch_generation AS "dispatchGeneration",
          fencing_token AS "fencingToken",
          lease_request_id AS "leaseRequestId"
        FROM runs
        WHERE id = ${message.runId}::uuid
          AND workspace_id = ${message.workspaceId}::uuid
        FOR UPDATE
      `;
      const run = runs[0];

      if (!run) {
        return { status: 'stale' };
      }

      if (!['queued', 'provisioning', 'running'].includes(run.status)) {
        return { status: 'ineligible' };
      }

      if (run.dispatchGeneration > message.dispatchGeneration) {
        return {
          status: 'rescheduled',
          message: {
            jobId: runDispatchJobId(parseUuid(run.id), run.dispatchGeneration),
            runId: parseUuid(run.id),
            workspaceId: parseUuid(run.workspaceId),
            attempt: run.attempt,
            dispatchGeneration: run.dispatchGeneration,
            leaseRequestId: parseUuid(run.leaseRequestId),
            schemaVersion: message.schemaVersion,
          },
        };
      }

      if (run.dispatchGeneration !== message.dispatchGeneration) {
        return { status: 'stale' };
      }

      if (run.leaseRequestId !== message.leaseRequestId) {
        return { status: 'stale' };
      }

      const databaseTime = await transaction.$queryRaw<{ now: Date }[]>`
        SELECT clock_timestamp() AS now
      `;
      const now = databaseTime[0].now;
      const currentLease = await transaction.workerLease.findFirst({
        where: { runId: run.id, releasedAt: null },
        orderBy: { fencingToken: 'desc' },
      });

      if (currentLease && currentLease.expiresAt > now) {
        return { status: 'active' };
      }

      if (currentLease) {
        await transaction.workerLease.update({
          where: { id: currentLease.id },
          data: { releasedAt: now },
        });
        const nextGeneration = run.dispatchGeneration + 1;
        const nextLeaseRequestId = parseUuid(randomUUID());
        await transaction.run.update({
          where: { id: run.id },
          data: {
            dispatchGeneration: nextGeneration,
            leaseRequestId: nextLeaseRequestId,
          },
        });

        return {
          status: 'rescheduled',
          message: {
            jobId: runDispatchJobId(parseUuid(run.id), nextGeneration),
            runId: parseUuid(run.id),
            workspaceId: parseUuid(run.workspaceId),
            attempt: run.attempt,
            dispatchGeneration: nextGeneration,
            leaseRequestId: nextLeaseRequestId,
            schemaVersion: message.schemaVersion,
          },
        };
      }

      const priorLease = await transaction.workerLease.findUnique({
        where: { leaseRequestId: message.leaseRequestId },
        select: { id: true },
      });
      if (priorLease) {
        return { status: 'duplicate' };
      }

      const nextFencingToken = run.fencingToken + 1n;
      if (nextFencingToken > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new RangeError(`Run ${run.id} exhausted safe fencing token values`);
      }
      const expiresAt = new Date(now.getTime() + leaseDurationMs);

      await transaction.run.update({
        where: { id: run.id },
        data: { fencingToken: nextFencingToken },
      });
      const lease = await transaction.workerLease.create({
        data: {
          tenantId: run.tenantId,
          workspaceId: run.workspaceId,
          runId: run.id,
          workerId,
          leaseRequestId: message.leaseRequestId,
          dispatchGeneration: message.dispatchGeneration,
          fencingToken: nextFencingToken,
          expiresAt,
          lastRenewedAt: now,
        },
      });

      return {
        status: 'claimed',
        lease: {
          leaseId: parseUuid(lease.id),
          runId: parseUuid(lease.runId),
          workerId: parseUuid(lease.workerId),
          expiresAt: parseUtcTimestamp(lease.expiresAt.toISOString()),
          fencingToken: Number(lease.fencingToken),
        },
      };
    });
  }

  isLeaseCurrent(lease: WorkerLease): Promise<boolean> {
    return this.prisma.$queryRaw<{ current: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM worker_leases lease
        JOIN runs run
          ON run.tenant_id = lease.tenant_id
         AND run.workspace_id = lease.workspace_id
         AND run.id = lease.run_id
        WHERE lease.id = ${lease.leaseId}::uuid
          AND lease.run_id = ${lease.runId}::uuid
          AND lease.worker_id = ${lease.workerId}::uuid
          AND lease.fencing_token = ${BigInt(lease.fencingToken)}
          AND lease.released_at IS NULL
          AND lease.expires_at > clock_timestamp()
          AND lease.dispatch_generation = run.dispatch_generation
          AND lease.fencing_token = run.fencing_token
      ) AS current
    `.then((rows) => rows[0].current);
  }

  async releaseLease(lease: WorkerLease): Promise<boolean> {
    const updated = await this.prisma.$executeRaw`
      UPDATE worker_leases AS lease
      SET released_at = clock_timestamp()
      FROM runs AS run
      WHERE lease.id = ${lease.leaseId}::uuid
        AND lease.run_id = ${lease.runId}::uuid
        AND lease.worker_id = ${lease.workerId}::uuid
        AND lease.fencing_token = ${BigInt(lease.fencingToken)}
        AND lease.released_at IS NULL
        AND lease.expires_at > clock_timestamp()
        AND lease.tenant_id = run.tenant_id
        AND lease.workspace_id = run.workspace_id
        AND lease.run_id = run.id
        AND lease.dispatch_generation = run.dispatch_generation
        AND lease.fencing_token = run.fencing_token
    `;

    return updated === 1;
  }

  async renewLease(lease: WorkerLease, leaseDurationMs: number): Promise<boolean> {
    if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 1) {
      throw new RangeError('leaseDurationMs must be a positive safe integer');
    }

    const updated = await this.prisma.$executeRaw`
      UPDATE worker_leases AS lease
      SET
        expires_at = clock_timestamp() + (${leaseDurationMs} * INTERVAL '1 millisecond'),
        last_renewed_at = clock_timestamp()
      FROM runs AS run
      WHERE lease.id = ${lease.leaseId}::uuid
        AND lease.run_id = ${lease.runId}::uuid
        AND lease.worker_id = ${lease.workerId}::uuid
        AND lease.fencing_token = ${BigInt(lease.fencingToken)}
        AND lease.released_at IS NULL
        AND lease.expires_at > clock_timestamp()
        AND lease.tenant_id = run.tenant_id
        AND lease.workspace_id = run.workspace_id
        AND lease.run_id = run.id
        AND lease.dispatch_generation = run.dispatch_generation
        AND lease.fencing_token = run.fencing_token
    `;

    return updated === 1;
  }
}
