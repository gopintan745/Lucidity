import type { PrismaClient } from '@prisma/client';

import {
  CreateTaskConflictError,
  CreateTaskScopeError,
  CreateTaskService,
  type CreateTaskActorContext,
  type CreateTaskResponse,
} from './create-task.service.js';
import { validateCreateTaskInput, type ApiProblem } from './create-task.validator.js';

export interface CreateTaskHttpResult {
  readonly status: 201 | 400 | 409 | 500;
  readonly body: CreateTaskResponse | ApiProblem;
}

export async function handleCreateTaskHttp(
  prisma: PrismaClient,
  actor: CreateTaskActorContext,
  body: unknown,
): Promise<CreateTaskHttpResult> {
  const validation = validateCreateTaskInput(body);
  if (!validation.ok) {
    return { status: 400, body: validation.problem };
  }

  try {
    const result = await new CreateTaskService(prisma).create(actor, validation.value);
    return { status: 201, body: result };
  } catch (error) {
    if (error instanceof CreateTaskScopeError) {
      return {
        status: 400,
        body: {
          type: 'https://lucidity.dev/problems/validation-scope-invalid',
          title: 'Invalid workspace scope',
          status: 400,
          code: error.code,
          detail: error.message,
        },
      };
    }
    if (error instanceof CreateTaskConflictError) {
      return {
        status: 409,
        body: {
          type: 'https://lucidity.dev/problems/idempotency-key-conflict',
          title: 'Idempotency key conflict',
          status: 409,
          code: error.code,
          detail: error.message,
        } as ApiProblem,
      };
    }
    throw error;
  }
}
