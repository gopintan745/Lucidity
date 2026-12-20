import type { PrismaClient, Prisma } from '@prisma/client';

export interface GenericDomainEvent {
  readonly id: string;
  readonly tenantId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateSequence: bigint;
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly payload: Prisma.JsonValue;
}

export interface GenericEventHandler<TPayload = unknown> {
  readonly eventType: string;
  readonly version: number;
  readonly validatePayload?: (payload: unknown) => boolean;
  handle(event: GenericDomainEvent & { readonly payload: TPayload }): Promise<void>;
}

export type DispatchOutcome =
  | { readonly kind: 'dispatched' }
  | { readonly kind: 'retry'; readonly code: string; readonly message: string }
  | { readonly kind: 'dead-letter'; readonly code: string; readonly message: string };

export class EventHandlerRegistry {
  private readonly handlers = new Map<string, GenericEventHandler>();

  register(handler: GenericEventHandler): void {
    if (!handler.eventType || !Number.isInteger(handler.version) || handler.version < 1) {
      throw new TypeError('Event handlers require an eventType and positive integer version');
    }
    const key = this.key(handler.eventType, handler.version);
    if (this.handlers.has(key)) {
      throw new Error(`Duplicate event handler: ${key}`);
    }
    this.handlers.set(key, handler);
  }

  resolve(eventType: string, version: number): GenericEventHandler | undefined {
    return this.handlers.get(this.key(eventType, version));
  }

  private key(eventType: string, version: number): string {
    return `${eventType}:v${version}`;
  }
}

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
}

export interface GenericDispatcherOptions {
  readonly retryPolicy?: RetryPolicy;
  readonly leaseDurationMs?: number;
  readonly dispatcherId?: string;
  readonly concurrency?: number;
}

interface ClaimedDelivery {
  readonly id: string;
  readonly tenantId: string;
  readonly outboxEventId: string;
  readonly destination: string;
  readonly claimGeneration: number;
  readonly eventId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateSequence: bigint;
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly payload: Prisma.JsonValue;
  readonly attempts: number;
}

export class GenericOutboxDispatcher {
  readonly retryPolicy: RetryPolicy;
  readonly leaseDurationMs: number;
  readonly dispatcherId: string;
  readonly concurrency: number;

  constructor(
    private readonly prisma: PrismaClient,
    readonly registry: EventHandlerRegistry,
    options: GenericDispatcherOptions = {},
  ) {
    this.retryPolicy = options.retryPolicy ?? {
      maxAttempts: 3,
      initialDelayMs: 100,
      maxDelayMs: 60_000,
    };
    this.leaseDurationMs = options.leaseDurationMs ?? 60_000;
    this.dispatcherId = options.dispatcherId ?? 'generic-outbox-dispatcher';
    this.concurrency = options.concurrency ?? 4;

    if (!Number.isInteger(this.retryPolicy.maxAttempts) || this.retryPolicy.maxAttempts < 1) {
      throw new RangeError('retryPolicy.maxAttempts must be a positive integer');
    }
    if (!Number.isInteger(this.leaseDurationMs) || this.leaseDurationMs < 1) {
      throw new RangeError('leaseDurationMs must be a positive integer');
    }
    if (!Number.isInteger(this.concurrency) || this.concurrency < 1) {
      throw new RangeError('concurrency must be a positive integer');
    }
  }

  async dispatchBatch(batchSize = 50): Promise<number> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new RangeError('batchSize must be an integer between 1 and 100');
    }

    const claimed = await this.claimBatch(batchSize);
    for (let offset = 0; offset < claimed.length; offset += this.concurrency) {
      await Promise.all(
        claimed
          .slice(offset, offset + this.concurrency)
          .map((delivery) => this.processDelivery(delivery)),
      );
    }
    return claimed.length;
  }

  async recordConsumerInbox(
    tenantId: string,
    consumerName: string,
    eventId: string,
  ): Promise<boolean> {
    try {
      await this.prisma.outboxConsumerInbox.create({
        data: { tenantId, consumerName, eventId },
      });
      return true;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  private async claimBatch(batchSize: number): Promise<ClaimedDelivery[]> {
    return this.prisma.$queryRaw<ClaimedDelivery[]>`
      WITH candidates AS (
        SELECT delivery.id
        FROM outbox_deliveries delivery
        WHERE (
          delivery.status IN ('pending', 'retry_pending')
          AND COALESCE(delivery.next_attempt_at, clock_timestamp()) <= clock_timestamp()
        ) OR (
          delivery.status = 'processing'
          AND delivery.lease_expires_at IS NOT NULL
          AND delivery.lease_expires_at < clock_timestamp()
        )
        ORDER BY delivery.created_at ASC, delivery.id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      )
      UPDATE outbox_deliveries AS delivery
      SET
        status = 'processing',
        locked_at = clock_timestamp(),
        locked_by = ${this.dispatcherId},
        lease_expires_at = clock_timestamp() + (${this.leaseDurationMs} * INTERVAL '1 millisecond'),
        claim_generation = delivery.claim_generation + 1,
        attempts = delivery.attempts + 1
      FROM candidates
      , outbox_events AS event
      WHERE delivery.id = candidates.id
        AND event.tenant_id = delivery.tenant_id
        AND event.id = delivery.outbox_event_id
      RETURNING
        delivery.id,
        delivery.tenant_id AS "tenantId",
        delivery.outbox_event_id AS "outboxEventId",
        delivery.destination,
        delivery.claim_generation AS "claimGeneration",
        event.id AS "eventId",
        event.aggregate_type AS "aggregateType",
        event.aggregate_id::text AS "aggregateId",
        event.aggregate_sequence AS "aggregateSequence",
        event.event_type AS "eventType",
        event.schema_version AS "schemaVersion",
        event.payload,
        delivery.attempts
    `;
  }

  private async processDelivery(delivery: ClaimedDelivery): Promise<void> {
    const event: GenericDomainEvent = {
      id: delivery.eventId,
      tenantId: delivery.tenantId,
      aggregateType: delivery.aggregateType,
      aggregateId: delivery.aggregateId,
      aggregateSequence: delivery.aggregateSequence,
      eventType: delivery.eventType,
      schemaVersion: delivery.schemaVersion,
      payload: delivery.payload,
    };

    let outcome: DispatchOutcome;
    const handler = this.registry.resolve(event.eventType, event.schemaVersion);
    if (!handler) {
      outcome = {
        kind: 'dead-letter',
        code: 'UNSUPPORTED_EVENT_TYPE_OR_VERSION',
        message: `No handler registered for ${event.eventType}:v${event.schemaVersion}`,
      };
    } else {
      try {
        if (handler.validatePayload && !handler.validatePayload(event.payload)) {
          outcome = {
            kind: 'dead-letter',
            code: 'INVALID_EVENT_PAYLOAD',
            message: `Payload failed validation for ${event.eventType}:v${event.schemaVersion}`,
          };
        } else {
          await handler.handle({ ...event, payload: event.payload });
          outcome = { kind: 'dispatched' };
        }
      } catch (error) {
        const classified = this.classifyHandlerError(error);
        outcome = classified.retryable
          ? { kind: 'retry', code: classified.code, message: classified.message }
          : { kind: 'dead-letter', code: classified.code, message: classified.message };
      }
    }

    await this.persistOutcome(delivery, outcome);
  }

  private classifyHandlerError(error: unknown): {
    readonly retryable: boolean;
    readonly code: string;
    readonly message: string;
  } {
    if (error instanceof Error) {
      const retryable = (error as Error & { retryable?: boolean }).retryable !== false;
      return {
        retryable,
        code: (error as Error & { code?: string }).code ?? 'HANDLER_FAILURE',
        message: error.message.slice(0, 500),
      };
    }
    return { retryable: true, code: 'HANDLER_FAILURE', message: 'Handler failed' };
  }

  private async persistOutcome(delivery: ClaimedDelivery, outcome: DispatchOutcome): Promise<void> {
    if (outcome.kind === 'dispatched') {
      await this.prisma.outboxDelivery.updateMany({
        where: {
          id: delivery.id,
          tenantId: delivery.tenantId,
          status: 'PROCESSING',
          lockedBy: this.dispatcherId,
          claimGeneration: delivery.claimGeneration,
        },
        data: {
          status: 'DISPATCHED',
          dispatchedAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });
      return;
    }

    if (outcome.kind === 'retry' && delivery.attempts < this.retryPolicy.maxAttempts) {
      const delay = this.retryDelayMs(delivery.attempts);
      await this.prisma.outboxDelivery.updateMany({
        where: {
          id: delivery.id,
          tenantId: delivery.tenantId,
          status: 'PROCESSING',
          lockedBy: this.dispatcherId,
          claimGeneration: delivery.claimGeneration,
        },
        data: {
          status: 'RETRY_PENDING',
          nextAttemptAt: new Date(Date.now() + delay),
          lockedAt: null,
          lockedBy: null,
          leaseExpiresAt: null,
          lastErrorCode: outcome.code,
          lastErrorMessage: outcome.message,
        },
      });
      return;
    }

    await this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.outboxDelivery.findFirst({
        where: {
          id: delivery.id,
          tenantId: delivery.tenantId,
          status: 'PROCESSING',
          lockedBy: this.dispatcherId,
          claimGeneration: delivery.claimGeneration,
        },
      });
      if (!claimed) {
        return;
      }

      await transaction.outboxDeadLetter.create({
        data: {
          tenantId: delivery.tenantId,
          deliveryId: delivery.id,
          outboxEventId: delivery.eventId,
          eventType: delivery.eventType,
          eventVersion: delivery.schemaVersion,
          destination: delivery.destination,
          payload: delivery.payload as Prisma.InputJsonValue,
          failureCode: outcome.kind === 'retry' ? outcome.code : outcome.code,
          failureReason: outcome.kind === 'retry' ? outcome.message : outcome.message,
          attempts: delivery.attempts,
          failedAt: new Date(),
        },
      });
      await transaction.outboxDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'DEAD_LETTERED',
          deadLetteredAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          leaseExpiresAt: null,
          lastErrorCode: outcome.kind === 'retry' ? outcome.code : outcome.code,
          lastErrorMessage: outcome.kind === 'retry' ? outcome.message : outcome.message,
        },
      });
    });
  }

  private retryDelayMs(attempt: number): number {
    const exponential = Math.min(
      this.retryPolicy.initialDelayMs * 2 ** Math.max(0, attempt - 1),
      this.retryPolicy.maxDelayMs,
    );
    return Math.floor(exponential * (0.5 + Math.random()));
  }
}
