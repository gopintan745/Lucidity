import type { PrismaClient } from '@prisma/client';

import { CancelRunService, type CancelRunActorContext } from './cancel-run.service.js';
import { validateCancelRunInput } from './cancel-run.validator.js';

export async function handleCancelRunHttp(
  prisma: PrismaClient,
  actor: CancelRunActorContext,
  runId: string,
  body: unknown,
) {
  const validation = validateCancelRunInput(body);
  if (!validation.ok) {
    return { status: 400 as const, body: validation.problem };
  }

  return new CancelRunService(prisma).cancel(actor, runId, validation.value);
}
