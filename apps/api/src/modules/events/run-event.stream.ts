import type { RunEvent } from '@prisma/client';
import {
  serializeEvent,
  type EventEnvelope,
  type EventType,
  type JsonValue,
  type UUID,
} from '@lucidity-runtime/contracts';
import type { PrismaClient } from '@prisma/client';

import type { RunScope } from '../../persistence/database-client.js';
import { createModuleRepositories } from '../../persistence/repositories.js';

const EVENT_POLL_INTERVAL_MS = 1_000;

export type RunEventWriter = (frame: string) => Promise<void>;

function eventFrame(event: RunEvent): string {
  if (!/^[a-z][a-z0-9.-]*$/.test(event.type)) {
    throw new TypeError('Stored event type is not safe for SSE framing');
  }
  if (event.sequence > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Stored event sequence exceeds the public cursor range');
  }

  const envelope: EventEnvelope = {
    id: event.id as UUID,
    type: event.type as EventType,
    schemaVersion: event.schemaVersion,
    aggregate: {
      type: 'run',
      id: event.runId as UUID,
      sequence: Number(event.sequence),
    },
    occurredAt: event.occurredAt.toISOString() as EventEnvelope['occurredAt'],
    tenantId: event.tenantId as UUID,
    traceId: event.traceId,
    data: event.data as JsonValue,
  };
  const data = serializeEvent(envelope);
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${data}\n\n`;
}

function waitForNextPoll(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, EVENT_POLL_INTERVAL_MS);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export async function streamRunEvents(
  prisma: PrismaClient,
  scope: RunScope,
  afterSequence: bigint,
  signal: AbortSignal,
  write: RunEventWriter,
): Promise<void> {
  const events = createModuleRepositories(prisma).events;
  let cursor = afterSequence;

  while (!signal.aborted) {
    const page = await events.findAfter(scope, cursor);
    if (page.length === 0) {
      await waitForNextPoll(signal);
      continue;
    }

    for (const event of page) {
      if (signal.aborted) return;
      await write(eventFrame(event));
      cursor = event.sequence;
    }
  }
}
