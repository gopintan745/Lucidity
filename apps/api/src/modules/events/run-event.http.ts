import type { PrismaClient } from '@prisma/client';
import { isUuid } from '@lucidity-runtime/contracts';

import type { RunScope } from '../../persistence/database-client.js';
import { createModuleRepositories } from '../../persistence/repositories.js';
import type { ApiProblem } from '../tasks/create-task.validator.js';

export interface RunEventStreamActorContext {
  readonly tenantId: string;
  readonly actorId: string;
  readonly workspaceId: string;
}

export type RunEventCursorSelection =
  | { readonly ok: true; readonly cursorId?: string }
  | { readonly ok: false; readonly problem: ApiProblem };

export type RunEventStreamPreparation =
  | { readonly status: 200; readonly scope: RunScope; readonly afterSequence: bigint }
  | { readonly status: 400 | 404; readonly body: ApiProblem };

function problem(
  status: 400 | 404,
  code: string,
  title: string,
  detail: string,
  field?: string,
): ApiProblem {
  return {
    type: `https://lucidity.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    code,
    detail,
    ...(field ? { field } : {}),
  };
}

export function selectRunEventCursor(
  lastEventId: string | string[] | undefined,
  after: string | string[] | undefined,
): RunEventCursorSelection {
  const useHeader = lastEventId !== undefined && lastEventId !== '';
  const value = useHeader ? lastEventId : after;
  const field = useHeader ? 'Last-Event-ID' : 'after';

  if (value === undefined || value === '') return { ok: true };
  if (typeof value !== 'string' || !isUuid(value)) {
    return {
      ok: false,
      problem: problem(
        400,
        'VALIDATION_EVENT_CURSOR_INVALID',
        'Invalid event cursor',
        'The event cursor must be one persisted event UUID.',
        field,
      ),
    };
  }

  return { ok: true, cursorId: value };
}

export async function prepareRunEventStream(
  prisma: PrismaClient,
  actor: RunEventStreamActorContext,
  runId: string,
  cursorId?: string,
): Promise<RunEventStreamPreparation> {
  if (!isUuid(actor.tenantId) || !isUuid(actor.actorId) || !isUuid(actor.workspaceId)) {
    return {
      status: 400,
      body: problem(
        400,
        'VALIDATION_SCOPE_INVALID',
        'Invalid run scope',
        'Tenant, actor, and workspace scope must be canonical UUIDs.',
      ),
    };
  }
  if (!isUuid(runId)) {
    return {
      status: 400,
      body: problem(
        400,
        'VALIDATION_SCOPE_INVALID',
        'Invalid run scope',
        'runId must be a canonical UUID.',
        'runId',
      ),
    };
  }

  const scope: RunScope = {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    runId,
  };
  const repositories = createModuleRepositories(prisma);
  const run = await repositories.runs.findScoped(scope);
  if (!run) {
    return {
      status: 404,
      body: problem(
        404,
        'RUN_NOT_FOUND',
        'Run not found',
        'Run is outside scope or does not exist.',
        'runId',
      ),
    };
  }

  let afterSequence = 0n;
  if (cursorId) {
    const cursorEvent = await repositories.events.findSequenceById(scope, cursorId);
    if (!cursorEvent) {
      return {
        status: 400,
        body: problem(
          400,
          'VALIDATION_EVENT_CURSOR_INVALID',
          'Invalid event cursor',
          'The event cursor does not belong to this run.',
          'after',
        ),
      };
    }
    afterSequence = cursorEvent.sequence;
  }

  return { status: 200, scope, afterSequence };
}
