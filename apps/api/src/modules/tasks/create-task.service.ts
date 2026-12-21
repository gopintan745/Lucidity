import { createHash, randomUUID } from 'node:crypto';

import type { Prisma, PrismaClient } from '@prisma/client';

import type { CreateTaskHttpInput } from './create-task.validator.js';
import { createModuleRepositories } from '../../persistence/repositories.js';

export interface CreateTaskActorContext {
  readonly tenantId: string;
  readonly actorId: string;
}

export interface CreateTaskResponse {
  readonly taskId: string;
  readonly runId: string;
}

export class CreateTaskConflictError extends Error {
  readonly code = 'IDEMPOTENCY_KEY_CONFLICT';

  constructor() {
    super('Idempotency key was already used for a different create-task request');
  }
}

export class CreateTaskScopeError extends Error {
  readonly code = 'VALIDATION_SCOPE_INVALID';

  constructor(detail: string) {
    super(detail);
  }
}

function placementForPrisma(
  placement: CreateTaskHttpInput['placement'],
): 'LOCAL' | 'CLOUD' | 'HYBRID' {
  if (placement === 'cloud') {
    return 'CLOUD';
  }
  if (placement === 'hybrid') {
    return 'HYBRID';
  }
  return 'LOCAL';
}

function stableRequestRecord(input: CreateTaskHttpInput): object {
  return {
    workspaceId: input.workspaceId,
    projectId: input.projectId ?? null,
    agent: input.agent,
    objective: input.objective,
    placement: input.placement ?? 'local',
    limits: input.limits ?? null,
    inputArtifactIds: input.inputArtifactIds ? [...input.inputArtifactIds] : [],
    metadata: input.metadata ? { ...input.metadata } : {},
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function requestHash(input: CreateTaskHttpInput): string {
  return createHash('sha256')
    .update(canonicalJson(stableRequestRecord(input)))
    .digest('hex');
}

export class CreateTaskService {
  constructor(private readonly prisma: PrismaClient) {}

  async create(
    actor: CreateTaskActorContext,
    input: CreateTaskHttpInput,
  ): Promise<CreateTaskResponse> {
    if (!/^[0-9a-f-]{36}$/i.test(actor.tenantId) || !/^[0-9a-f-]{36}$/i.test(actor.actorId)) {
      throw new CreateTaskScopeError('tenantId and actorId must be canonical UUIDs');
    }

    return this.prisma.$transaction(async (transaction) => {
      const repositories = createModuleRepositories(transaction);
      const workspace = await transaction.workspace.findFirst({
        where: { id: input.workspaceId, tenantId: actor.tenantId },
        select: { id: true },
      });
      if (!workspace) {
        throw new CreateTaskScopeError('workspaceId is outside the actor tenant scope');
      }

      if (input.projectId) {
        const project = await transaction.project.findFirst({
          where: {
            id: input.projectId,
            tenantId: actor.tenantId,
            workspaceId: input.workspaceId,
          },
          select: { id: true },
        });
        if (!project) {
          throw new CreateTaskScopeError('projectId is outside the workspace scope');
        }
      }

      const existing = await repositories.tasks.findByIdempotency(
        actor.tenantId,
        actor.actorId,
        input.idempotencyKey,
      );
      if (existing) {
        const existingRun = await repositories.runs.findFirstAttempt(existing.id);
        if (!existingRun) {
          throw new CreateTaskScopeError('Existing idempotency record has no initial run');
        }
        const policyRules =
          typeof existingRun.policySnapshot === 'object' &&
          existingRun.policySnapshot !== null &&
          'rules' in existingRun.policySnapshot
            ? (existingRun.policySnapshot as { rules?: { requestHash?: unknown } }).rules
            : undefined;
        if (policyRules?.requestHash === requestHash(input)) {
          return { taskId: existing.id, runId: existingRun.id };
        }
        throw new CreateTaskConflictError();
      }

      const taskId = randomUUID();
      const runId = randomUUID();
      const now = new Date();
      const placement = placementForPrisma(input.placement);

      const task = await repositories.tasks.create({
        id: taskId,
        tenantId: actor.tenantId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        createdBy: actor.actorId,
        idempotencyKey: input.idempotencyKey,
        profileId: `${input.agent.id}:${input.agent.version}`,
        userMessage: input.objective,
        placement,
      });

      const policySnapshot: Prisma.JsonObject = {
        version: 'policy-stub-v1',
        rules: {
          placement: input.placement ?? 'local',
          limits: input.limits
            ? {
                maxSteps: input.limits.maxSteps,
                maxToolCalls: input.limits.maxToolCalls,
                ...(input.limits.maxTokens !== undefined
                  ? { maxTokens: input.limits.maxTokens }
                  : {}),
                timeoutMs: input.limits.timeoutMs,
                maxRetries: input.limits.maxRetries,
              }
            : null,
          projectId: input.projectId ?? null,
          inputArtifactIds: input.inputArtifactIds ? Array.from(input.inputArtifactIds) : [],
          metadata: input.metadata ? Object.fromEntries(Object.entries(input.metadata)) : {},
          requestHash: requestHash(input),
        },
      };

      const run = await repositories.runs.create({
        id: runId,
        tenantId: actor.tenantId,
        workspaceId: input.workspaceId,
        taskId: task.id,
        attempt: 1,
        status: 'QUEUED',
        placement,
        agentVersion: input.agent.version,
        policySnapshot,
      });

      await repositories.events.append({
        id: randomUUID(),
        tenantId: actor.tenantId,
        workspaceId: input.workspaceId,
        runId: run.id,
        sequence: 1n,
        type: 'run.queued',
        schemaVersion: 1,
        occurredAt: now,
        traceId: randomUUID(),
        data: {
          runId: run.id,
          taskId: task.id,
          attempt: 1,
        },
      });

      await repositories.outbox.enqueue({
        id: randomUUID(),
        tenantId: actor.tenantId,
        aggregateType: 'run',
        aggregateId: run.id,
        aggregateSequence: 1n,
        eventType: 'run.queued',
        schemaVersion: 1,
        payload: {
          runId: run.id,
          taskId: task.id,
          attempt: 1,
        },
      });

      return { taskId: task.id, runId: run.id };
    });
  }
}
