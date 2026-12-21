import { isUuid, type Placement, type RunLimits, type UUID } from '@lucidity-runtime/contracts';

export interface CreateTaskHttpInput {
  readonly workspaceId: UUID;
  readonly projectId?: UUID;
  readonly agent: {
    readonly id: UUID;
    readonly version: string;
  };
  readonly objective: string;
  readonly placement?: Placement;
  readonly limits?: RunLimits;
  readonly inputArtifactIds?: readonly UUID[];
  readonly idempotencyKey: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface ApiProblem {
  readonly type: string;
  readonly title: string;
  readonly status: 400 | 404 | 409;
  readonly code: string;
  readonly detail: string;
  readonly field?: string;
}

export type CreateTaskValidationResult =
  | { readonly ok: true; readonly value: CreateTaskHttpInput }
  | { readonly ok: false; readonly problem: ApiProblem };

const PROBLEM_TYPE_BASE = 'https://lucidity.dev/problems';

function problem(
  code: string,
  title: string,
  detail: string,
  field?: string,
): CreateTaskValidationResult {
  return {
    ok: false,
    problem: {
      type: `${PROBLEM_TYPE_BASE}/${code.toLowerCase().replaceAll('_', '-')}`,
      title,
      status: 400,
      code,
      detail,
      ...(field ? { field } : {}),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function isOptionalPositiveInteger(value: unknown): value is number | undefined {
  return value === undefined || isPositiveInteger(value);
}

function validateLimits(value: unknown): CreateTaskValidationResult | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return problem(
      'VALIDATION_BUDGET_INVALID',
      'Invalid run budgets',
      'limits must be an object.',
      'limits',
    );
  }
  if (
    !isPositiveInteger(value.maxSteps) ||
    !isPositiveInteger(value.maxToolCalls) ||
    !isOptionalPositiveInteger(value.maxTokens) ||
    !isPositiveInteger(value.timeoutMs) ||
    !isPositiveInteger(value.maxRetries)
  ) {
    return problem(
      'VALIDATION_BUDGET_INVALID',
      'Invalid run budgets',
      'limits.maxSteps, limits.maxToolCalls, limits.timeoutMs, and limits.maxRetries must be positive safe integers; limits.maxTokens, when provided, must be a positive safe integer.',
      'limits',
    );
  }
  if (
    Object.keys(value).some(
      (key) => !['maxSteps', 'maxToolCalls', 'maxTokens', 'timeoutMs', 'maxRetries'].includes(key),
    )
  ) {
    return problem(
      'VALIDATION_BUDGET_INVALID',
      'Invalid run budgets',
      'limits contains unsupported fields.',
      'limits',
    );
  }
  return undefined;
}

export function validateCreateTaskInput(value: unknown): CreateTaskValidationResult {
  if (!isRecord(value)) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'Request body must be a JSON object.',
    );
  }

  if (!isUuid(value.workspaceId)) {
    return problem(
      'VALIDATION_SCOPE_INVALID',
      'Invalid workspace scope',
      'workspaceId must be a canonical UUID.',
      'workspaceId',
    );
  }
  if (value.projectId !== undefined && !isUuid(value.projectId)) {
    return problem(
      'VALIDATION_SCOPE_INVALID',
      'Invalid workspace scope',
      'projectId must be a canonical UUID when provided.',
      'projectId',
    );
  }

  if (!isRecord(value.agent)) {
    return problem(
      'VALIDATION_PROFILE_INVALID',
      'Invalid agent profile',
      'agent must be an object.',
      'agent',
    );
  }
  if (!isUuid(value.agent.id)) {
    return problem(
      'VALIDATION_PROFILE_INVALID',
      'Invalid agent profile',
      'agent.id must be a canonical UUID.',
      'agent.id',
    );
  }
  if (typeof value.agent.version !== 'string' || value.agent.version.trim().length === 0) {
    return problem(
      'VALIDATION_PROFILE_INVALID',
      'Invalid agent profile',
      'agent.version must be a non-empty string.',
      'agent.version',
    );
  }
  if (Object.keys(value.agent).some((key) => !['id', 'version'].includes(key))) {
    return problem(
      'VALIDATION_PROFILE_INVALID',
      'Invalid agent profile',
      'agent contains unsupported fields.',
      'agent',
    );
  }

  if (typeof value.objective !== 'string' || value.objective.trim().length === 0) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'objective must be a non-empty string.',
      'objective',
    );
  }
  if (value.objective.length > 32_768) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'objective exceeds the 32,768 character limit.',
      'objective',
    );
  }

  if (
    value.placement !== undefined &&
    !['local', 'cloud', 'hybrid'].includes(String(value.placement))
  ) {
    return problem(
      'VALIDATION_PLACEMENT_INVALID',
      'Invalid placement',
      'placement must be one of: local, cloud, hybrid.',
      'placement',
    );
  }

  const limitsResult = validateLimits(value.limits);
  if (limitsResult) {
    return limitsResult;
  }

  if (
    value.inputArtifactIds !== undefined &&
    (!Array.isArray(value.inputArtifactIds) ||
      value.inputArtifactIds.length > 256 ||
      value.inputArtifactIds.some((id) => !isUuid(id)))
  ) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'inputArtifactIds must contain at most 256 canonical UUIDs.',
      'inputArtifactIds',
    );
  }

  if (typeof value.idempotencyKey !== 'string' || value.idempotencyKey.trim().length === 0) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'idempotencyKey must be a non-empty string.',
      'idempotencyKey',
    );
  }
  if (value.idempotencyKey.length > 256) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'idempotencyKey exceeds the 256 character limit.',
      'idempotencyKey',
    );
  }

  if (value.metadata !== undefined) {
    if (
      !isRecord(value.metadata) ||
      Object.entries(value.metadata).some(
        ([key, metadataValue]) =>
          key.length === 0 || key.length > 128 || typeof metadataValue !== 'string',
      )
    ) {
      return problem(
        'VALIDATION_SCHEMA_INVALID',
        'Invalid create-task request',
        'metadata must map string keys to string values.',
        'metadata',
      );
    }
  }

  const allowedRootKeys = [
    'workspaceId',
    'projectId',
    'agent',
    'objective',
    'placement',
    'limits',
    'inputArtifactIds',
    'idempotencyKey',
    'metadata',
  ];
  if (Object.keys(value).some((key) => !allowedRootKeys.includes(key))) {
    return problem(
      'VALIDATION_SCHEMA_INVALID',
      'Invalid create-task request',
      'Request body contains unsupported fields.',
    );
  }

  const limits = value.limits as Record<string, number> | undefined;
  return {
    ok: true,
    value: {
      workspaceId: value.workspaceId as UUID,
      ...(value.projectId !== undefined ? { projectId: value.projectId as UUID } : {}),
      agent: {
        id: value.agent.id as UUID,
        version: (value.agent.version as string).trim(),
      },
      objective: value.objective.trim(),
      ...(value.placement !== undefined ? { placement: value.placement as Placement } : {}),
      ...(limits
        ? {
            limits: {
              maxSteps: limits.maxSteps,
              maxToolCalls: limits.maxToolCalls,
              ...(limits.maxTokens !== undefined ? { maxTokens: limits.maxTokens } : {}),
              timeoutMs: limits.timeoutMs,
              maxRetries: limits.maxRetries,
            },
          }
        : {}),
      ...(value.inputArtifactIds !== undefined
        ? { inputArtifactIds: [...(value.inputArtifactIds as readonly UUID[])] }
        : {}),
      idempotencyKey: value.idempotencyKey,
      ...(value.metadata !== undefined
        ? { metadata: { ...(value.metadata as Record<string, string>) } }
        : {}),
    },
  };
}
