# Fault-Isolated Outbox Event Dispatch

**Status:** Proposed implementation design\
**Scope:** General-purpose hybrid local/cloud agent runtime\
**Primary components:** NestJS/TypeScript control plane, PostgreSQL
transactional outbox, event router, handlers, retry scheduler and
dead-letter storage

## Implementation boundary

This document is a design proposal, not evidence that the general-purpose dispatcher exists. The current Prisma outbox lifecycle has a single `published_at` field plus attempt/error metadata, and the implemented publisher selects only `run.queued` rows for BullMQ run jobs. It has no generic handler registry, per-destination delivery state, retry schedule, claim lease, quarantine, or dead-letter lifecycle. Do not let a future subscriber reuse `published_at` as if another destination's delivery were complete. M2-10/M2-11 in the [Implementation Roadmap](./Implementation-Roadmap.md) own the contract decision and implementation.

---

## 1. Purpose

This document specifies how to route transactional outbox events so that
one unsupported, malformed or failing row cannot block dispatch of other
eligible rows.

The core rule is:

> Every outbox row must receive an independent dispatch outcome. A
> failure affecting one event must not abort the processing of unrelated
> events.

The design uses PostgreSQL as the authoritative store, a versioned event
envelope, a handler registry, bounded-concurrency dispatch, retry
scheduling, dead-letter handling and idempotent consumers.

The design intentionally avoids introducing Kafka or another message
broker as a prerequisite. Redis/BullMQ may wake or coordinate dispatcher
jobs, but PostgreSQL remains the source of truth for delivery state.

## 2. Problem statement

Consider a batch of pending rows:

ID Event type Expected outcome

---

101 `run.started` Dispatch
102 `tool.executed` Dispatch
103 `unknown.event` Quarantine
104 `run.completed` Dispatch
105 `artifact.created` Dispatch

A dispatcher that processes rows in a single loop without per-row error
isolation can stop at row 103. Rows 104 and 105 then remain unprocessed
even though they are valid.

The dispatcher must instead:

1. Claim eligible rows safely.
2. Validate each event envelope.
3. Resolve a handler by event type and version.
4. Process each row independently.
5. Record success, retry or quarantine for that row.
6. Continue with the remaining claimed rows.

## 3. Design principles

- **Failure isolation:** A failure for one row must not throw out of
  the batch-processing loop.
- **Explicit routing:** Event types are mapped to registered handlers;
  avoid large conditional blocks.
- **Versioned contracts:** Route using both event type and schema
  version.
- **Durable source of truth:** PostgreSQL stores pending, processing,
  dispatched, retry and dead-letter outcomes.
- **At-least-once delivery:** Duplicates are possible and must be
  handled through idempotency.
- **Bounded concurrency:** Do not launch an unbounded number of
  handlers.
- **Recoverable claims:** A crashed dispatcher must not leave rows
  permanently locked.
- **Observable failures:** Unsupported and malformed events are
  visible and diagnosable.
- **No silent loss:** Never discard an event merely because no handler
  is currently registered.

## 4. Proposed architecture

```mermaid
flowchart TD
    A[Domain service] --> B[PostgreSQL transaction]
    B --> C[Domain data]
    B --> D[Outbox row]
    D --> E[Outbox dispatcher]
    E --> F[Claim eligible rows]
    F --> G[Envelope and payload validation]
    G --> H[Event router]
    H --> I{Handler registered?}
    I -->|Yes| J[Execute handler]
    I -->|No| K[Quarantine unsupported event]
    J --> L{Outcome}
    L -->|Success| M[Mark dispatched]
    L -->|Transient failure| N[Schedule retry]
    L -->|Permanent failure| O[Dead-letter]
```

### Component responsibilities

---

Component Responsibility

---

Outbox repository Atomically claims rows and persists
state transitions

Dispatcher Coordinates bounded batches and
isolates per-row failures

Event router Resolves an event type/version to a
handler

Handler registry Registers handlers and rejects
duplicate registrations

Event validator Validates envelope and
event-specific payload schema

Retry scheduler Computes and persists retry
eligibility

Dead-letter service Quarantines events that cannot be
processed automatically

Consumer inbox Deduplicates repeated deliveries at
downstream consumers

Observability layer Records metrics, structured logs
and trace context

-----------------------------------------------------------------------;

## 5. Versioned event envelope

Use a common envelope for all events.

```typescript
export interface DomainEvent<TPayload = unknown> {
  id: string;
  type: string;
  version: number;
  aggregateId: string;
  occurredAt: string;
  payload: TPayload;
  correlationId?: string;
  causationId?: string;
}
```

### Envelope rules

- `id` is globally unique and stable across retries.
- `type` is a namespaced event name, such as `run.started`.
- `version` is a positive integer describing the payload contract
  version.
- `aggregateId` identifies the aggregate that produced the event.
- `occurredAt` is an ISO-8601 timestamp.
- `correlationId` links related work across services and agents.
- `causationId` identifies the event or command that caused this
  event.
- `payload` must satisfy the schema registered for the event type and
  version.

A handler for `run.started:v1` must not silently process
`run.started:v2` unless an explicit compatibility or upcasting strategy
has been defined.

## 6. Handler contract and registry

### 6.1 Handler interface

```typescript
export interface EventHandler<TPayload = unknown> {
  readonly eventType: string;
  readonly version: number;

  handle(event: DomainEvent<TPayload>): Promise<void>;
}
```

Each handler should own one event type and version, and should contain
only the business work associated with that event.

Example:

```typescript
export interface RunStartedPayload {
  runId: string;
  agentId: string;
  projectId: string;
}

export class RunStartedHandler implements EventHandler<RunStartedPayload> {
  readonly eventType = 'run.started';
  readonly version = 1;

  async handle(event: DomainEvent<RunStartedPayload>): Promise<void> {
    // Perform the run.started side effect.
  }
}
```

### 6.2 Registry

```typescript
export class EventHandlerRegistry {
  private readonly handlers = new Map<string, EventHandler>();

  private key(type: string, version: number): string {
    return `${type}:v${version}`;
  }

  register(handler: EventHandler): void {
    if (!handler.eventType || handler.version < 1) {
      throw new Error('Invalid event handler registration');
    }

    const key = this.key(handler.eventType, handler.version);

    if (this.handlers.has(key)) {
      throw new Error(`Duplicate event handler: ${key}`);
    }

    this.handlers.set(key, handler);
  }

  resolve(eventType: string, version: number): EventHandler | undefined {
    return this.handlers.get(this.key(eventType, version));
  }
}
```

Register handlers during application startup. A duplicate registration
should fail startup rather than produce nondeterministic routing.

For larger systems, register a payload schema alongside each handler:

```typescript
export interface EventRegistration<TPayload = unknown> {
  eventType: string;
  version: number;
  schema: ZodType<TPayload>;
  handler: EventHandler<TPayload>;
}
```

This lets the router validate payloads before invoking handlers.

## 7. Outbox persistence model

The exact schema should align with the project's existing Prisma and
database specification. The following is a conceptual model, not a
drop-in migration.

Recommended fields:

Field Purpose

---

`id` Stable event ID / primary key
`eventType` Routing name
`eventVersion` Payload contract version
`aggregateType` Aggregate category
`aggregateId` Aggregate identifier
`payload` JSON event payload
`status` Current delivery state
`attempts` Number of processing attempts
`nextAttemptAt` Earliest retry time
`lockedAt` Claim timestamp
`lockedBy` Dispatcher instance ID
`leaseExpiresAt` Claim recovery deadline
`lastErrorCode` Machine-readable failure classification
`lastErrorMessage` Sanitized diagnostic message
`createdAt` Event creation time
`dispatchedAt` Successful dispatch timestamp

Suggested states:

```text
PENDING
PROCESSING
RETRY_PENDING
DISPATCHED
DEAD_LETTERED
```

Possible PostgreSQL indexes:

- `(status, nextAttemptAt, createdAt)` for eligible event lookup.
- `(status, leaseExpiresAt)` for expired-lease recovery.
- `(aggregateType, aggregateId, createdAt)` for aggregate history.
- A unique constraint on the stable event ID.

Avoid indexing the full JSON payload unless a concrete query requires
it.

## 8. Atomic claiming and concurrency

Multiple dispatcher instances may run at the same time. They must not
claim the same row concurrently.

Use a short database transaction with `FOR UPDATE SKIP LOCKED` to claim
a batch. Update the selected rows to `PROCESSING`, set `lockedBy`,
`lockedAt` and `leaseExpiresAt`, then commit before invoking external
handlers.

Illustrative SQL:

```sql
WITH candidates AS (
  SELECT id
  FROM outbox_events
  WHERE
    (
      status IN ('PENDING', 'RETRY_PENDING')
      AND COALESCE(next_attempt_at, now()) <= now()
    )
    OR (
      status = 'PROCESSING'
      AND lease_expires_at < now()
    )
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT $1
)
UPDATE outbox_events AS event
SET
  status = 'PROCESSING',
  locked_by = $2,
  locked_at = now(),
  lease_expires_at = now() + interval '60 seconds',
  attempts = attempts + 1
FROM candidates
WHERE event.id = candidates.id
RETURNING event.*;
```

Adapt the SQL to the actual schema and status representation. Ensure the
expired-lease branch is intentional: reclaiming a row whose previous
worker may still be running can cause duplicate handler execution.
Idempotency is therefore still required.

### Claiming rules

- Keep the claim transaction short.
- Do not hold database row locks while calling external services.
- Give each dispatcher instance a unique ID.
- Use a lease duration longer than normal handler execution, or renew
  leases for long-running handlers.
- Before recording a result, verify that the row is still owned by the
  same dispatcher/claim token.
- Recover expired claims after process crashes.
- Use bounded batch size and bounded handler concurrency.

A claim token or monotonically increasing claim generation can further
protect against a stale worker updating a row after its lease has been
reassigned.

## 9. Event routing and per-row failure isolation

The dispatcher should treat unsupported events as a controlled row
outcome.

```typescript
type DispatchOutcome =
  | { kind: 'dispatched' }
  | { kind: 'retry'; code: string; message: string }
  | { kind: 'dead-letter'; code: string; message: string };

async function dispatchOne(event: DomainEvent): Promise<DispatchOutcome> {
  const registration = eventRegistry.resolve(event.type, event.version);

  if (!registration) {
    return {
      kind: 'dead-letter',
      code: 'UNSUPPORTED_EVENT_TYPE_OR_VERSION',
      message: `No handler registered for ${event.type}:v${event.version}`,
    };
  }

  try {
    // Validate event envelope and payload using the registration schema.
    await registration.handler.handle(event);
    return { kind: 'dispatched' };
  } catch (error) {
    return classifyHandlerError(error);
  }
}
```

The function above illustrates the routing boundary. In the real
implementation, the registry should return the schema and handler
together, and the dispatcher should validate the envelope and payload
before execution.

### 9.1 Process each row independently

```typescript
async function processClaimedEvent(event: OutboxRecord, claim: ClaimContext): Promise<void> {
  try {
    const parsedEvent = parseAndValidateEnvelope(event);
    const outcome = await dispatchOne(parsedEvent);

    switch (outcome.kind) {
      case 'dispatched':
        await outboxRepository.markDispatched(event.id, claim);
        return;

      case 'retry':
        await outboxRepository.scheduleRetry(event.id, claim, outcome.code, outcome.message);
        return;

      case 'dead-letter':
        await deadLetterService.quarantine(event, claim, outcome.code, outcome.message);
        return;
    }
  } catch (error) {
    // Catch unexpected per-row errors too. A failure while recording
    // the outcome should be logged and left recoverable by lease expiry.
    logger.error('Unexpected outbox row failure', {
      eventId: event.id,
      error: sanitizeError(error),
    });
  }
}
```

Do not swallow persistence failures and pretend the row was handled. If
writing the outcome fails, leave the claim recoverable through lease
expiry and alert/record the infrastructure failure.

### 9.2 Bounded concurrency

Do not use unrestricted `Promise.all()` for an unbounded batch. Use a
concurrency limiter, such as `p-limit`, or a small worker pool.

Conceptual example:

```typescript
const limit = pLimit(8);

await Promise.all(
  claimedEvents.map((event) => limit(() => processClaimedEvent(event, claimContext(event)))),
);
```

The concurrency value should be configurable and tuned from database
capacity, handler latency and downstream rate limits.

The important property is that each task catches its own row-level
failure. The batch coordinator should also observe unexpected rejected
promises.

## 10. Failure classification

Not every failure should be treated the same way.

---

Failure Classification Action

---

No handler registered Permanent/configuration Dead-letter

Unsupported event Permanent/configuration Dead-letter
version

Invalid envelope Permanent/data integrity Dead-letter

Payload schema Permanent/data integrity Dead-letter
validation failure

Temporary network Transient Retry
failure

Temporary database Transient/infrastructure Retry or allow lease
outage recovery

Downstream rate limit Transient Retry using
`Retry-After` where
available

Handler timeout Usually transient Retry with limits

Permanent business-rule Permanent Dead-letter or explicit
rejection terminal outcome

Failure writing Infrastructure Do not claim success;
dispatch status recover via lease

--------------------------------------------------------------------------;

Use typed errors rather than parsing error-message strings.

Example:

```typescript
export type DispatchErrorCode =
  | 'UNSUPPORTED_EVENT_TYPE'
  | 'UNSUPPORTED_EVENT_VERSION'
  | 'INVALID_EVENT_ENVELOPE'
  | 'INVALID_EVENT_PAYLOAD'
  | 'HANDLER_TIMEOUT'
  | 'TRANSIENT_DEPENDENCY_FAILURE'
  | 'PERMANENT_HANDLER_FAILURE'
  | 'OUTBOX_PERSISTENCE_FAILURE';
```

## 11. Retry strategy

Use exponential backoff with jitter and a maximum attempt count.

Example policy:

```typescript
interface RetryPolicy {
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
}
```

A typical calculation:

```typescript
function retryDelayMs(attempt: number, initialDelayMs: number, maxDelayMs: number): number {
  const exponential = Math.min(initialDelayMs * 2 ** Math.max(0, attempt - 1), maxDelayMs);

  const jitter = 0.5 + Math.random();
  return Math.floor(exponential * jitter);
}
```

Use the computed delay to set `nextAttemptAt`. Once the maximum attempt
count is reached, move the event to the dead-letter state.

Do not retry unsupported event types on a tight loop. They are
configuration or compatibility failures and should be quarantined until
a compatible handler is deployed or the event is explicitly reprocessed.

## 12. Dead-letter handling

A dead-letter record should preserve enough information to diagnose and
safely reprocess the event.

Suggested fields:

---

Field Purpose

---

`id` Dead-letter record ID

`originalEventId` Original outbox event ID

`eventType` Event type

`eventVersion` Event version

`payload` Original payload, subject to
retention and privacy policy

`failureCode` Machine-readable reason

`failureReason` Sanitized diagnostic

`attempts` Attempts before quarantine

`failedAt` Quarantine time

`reprocessedAt` When reprocessing was initiated

`resolution` Optional operator resolution

-----------------------------------------------------------------------;

A separate dead-letter table is often clearer operationally than
overloading the outbox table, though a `DEAD_LETTERED` state in the
outbox should still record the terminal transition.

### Reprocessing safeguards

- Require an explicit operator or controlled administrative action.
- Preserve the original event ID for deduplication, or create a new
  delivery identity with a clear link to the original.
- Record who initiated reprocessing and why.
- Avoid replaying events against incompatible handler versions.
- Ensure the handler's side effects are idempotent.
- Do not expose secrets or sensitive payload fields in diagnostic
  interfaces.

## 13. Idempotency and duplicate delivery

A dispatcher can successfully invoke a handler and then crash before
marking the outbox row as dispatched. The row may be delivered again
after lease expiry.

Therefore, assume **at-least-once delivery**.

Each event must have a stable ID. Consumers that perform durable side
effects should use an inbox/processed-event table with a unique
constraint on the event ID.

Conceptual consumer flow:

```text
BEGIN TRANSACTION
  Insert event ID into consumer_inbox
  If unique conflict:
      Treat as already processed
  Else:
      Apply business side effect
COMMIT
```

The inbox insert and the consumer's database side effect should occur in
the same transaction whenever they share a database.

For external side effects that cannot share a transaction, use the
external provider's idempotency key where available, or design a
reconciliation mechanism.

Do not claim exactly-once delivery merely because the outbox row has a
unique ID.

## 14. Event ordering

Failure isolation and parallel dispatch can change completion order.

If strict ordering is required for events belonging to the same
aggregate:

- Partition work by `aggregateType` and `aggregateId`.
- Ensure only one event for a given aggregate is in flight at a time.
- Use an aggregate sequence number if ordering must be verified.
- Allow independent aggregates to process concurrently.

Do not impose global ordering unless the domain truly requires it.
Global ordering reduces throughput and increases the impact of a slow or
failing event.

## 15. Redis/BullMQ integration

Redis/BullMQ may be used to schedule dispatcher wake-ups or coordinate
background work.

Recommended division of responsibility:

Concern Source of truth

---

Event payload and delivery state PostgreSQL
Claim and lease state PostgreSQL
Retry eligibility PostgreSQL
Dead-letter record PostgreSQL
Dispatcher wake-up/job signal Redis/BullMQ, optional
Metrics and traces Observability backend

A Redis job should signal that work may be available. The dispatcher
must still query PostgreSQL and claim rows safely.

If Redis loses a queued wake-up, a periodic PostgreSQL poller should
still discover pending events. Never rely on a Redis queue as the only
durable record that an outbox event exists.

## 16. Observability

Use structured logs and metrics. Avoid logging full event payloads by
default.

### Suggested log fields

- `eventId`
- `eventType`
- `eventVersion`
- `aggregateId`
- `dispatcherId`
- `attempt`
- `outcome`
- `failureCode`
- `correlationId`
- `durationMs`

### Suggested metrics

Metric Purpose

---

`outbox_pending_count` Current backlog
`outbox_oldest_pending_age_seconds` Dispatch lag
`outbox_dispatched_total` Successful dispatch count
`outbox_retry_total` Retry count
`outbox_dead_letter_total` Quarantined event count
`outbox_unsupported_event_total` Unsupported type/version count
`outbox_handler_duration_seconds` Handler latency
`outbox_claim_expired_total` Crashed/stalled worker recovery
`outbox_dispatch_errors_total` Unexpected dispatch failures

Alert on sustained backlog growth, oldest-event age, repeated handler
failures and dead-letter spikes.

## 17. Testing strategy

Tests must prove that a single bad row cannot block valid rows.

### 17.1 Required automated tests

---

Test ID Scenario Expected result

---

OUTBOX-T01 Batch contains one Valid events dispatch;
unsupported event among unsupported event is
valid events quarantined

OUTBOX-T02 Event envelope is Only that row is
malformed quarantined

OUTBOX-T03 Payload fails its Only that row is
registered schema quarantined

OUTBOX-T04 Handler throws Retry is scheduled;
transient error later rows continue

OUTBOX-T05 Handler throws Event is dead-lettered;
permanent error later rows continue

OUTBOX-T06 Outcome persistence Event is not falsely
fails marked dispatched;
lease recovery remains
possible

OUTBOX-T07 Same event is delivered Consumer side effect
twice occurs once

OUTBOX-T08 Two dispatchers claim No row is actively
concurrently claimed by both

OUTBOX-T09 Dispatcher crashes Expired lease allows
after claiming recovery

OUTBOX-T10 Batch exceeds Active handlers never
configured concurrency exceed the limit

OUTBOX-T11 Same event type has two Correct versioned
versions handler is selected

OUTBOX-T12 Handler registration is Application
duplicated startup/registration
fails clearly

OUTBOX-T13 One handler is slow Other independent
events continue within
concurrency limits

OUTBOX-T14 Aggregate ordering is Events for one
enabled aggregate preserve
required order
-----------------------------------------------------------------------,

### 17.2 Essential mixed-batch test

Arrange five rows:

1. Valid event with a successful handler.
2. Valid event with a successful handler.
3. Unsupported event type.
4. Valid event with a transient failure.
5. Valid event with a successful handler.

Assert that:

- Rows 1, 2 and 5 are dispatched.
- Row 3 is dead-lettered.
- Row 4 is scheduled for retry.
- The batch completes without an uncaught row-level exception.
- No row is silently deleted or falsely marked successful.

### 17.3 Manual verification

1. Insert a batch containing supported and unsupported event types.
2. Run the dispatcher.
3. Inspect each row's status and attempt count.
4. Confirm valid rows dispatch despite the unsupported row.
5. Simulate a transient handler failure and verify retry scheduling.
6. Stop a dispatcher after claiming a row and verify lease recovery.
7. Run two dispatcher instances and inspect concurrent claims.
8. Replay a previously delivered event and verify consumer
   deduplication.

## 18. Implementation task breakdown

Tasks are deliberately small so a coding agent can implement, test and
review them independently.

---

Task ID Task Size Acceptance
criteria

---

OUTBOX-001 Define the XS TypeScript
versioned event contract and
envelope envelope unit
tests exist

OUTBOX-002 Define outbox XS State enum and
delivery states permitted
transitions are
documented and
tested

OUTBOX-003 Define the event XS Generic handler
handler interface contract
compiles and has
a focused test

OUTBOX-004 Implement handler S Registration,
registry resolution and
duplicate
detection work

OUTBOX-005 Implement event S Routes by exact
router event type and
version

OUTBOX-006 Register event S Router validates
payload schemas payload before
invoking handler

OUTBOX-007 Implement per-event S One event
dispatch outcome returns
dispatched,
retry or
dead-letter
outcome

OUTBOX-008 Isolate unexpected S One rejected row
per-row errors does not
terminate batch
processing

OUTBOX-009 Add S Unknown
unsupported-event type/version is
quarantine recorded durably
and not
hot-retried

OUTBOX-010 Add retry S Transient errors
scheduling persist attempt
count and next
attempt time

OUTBOX-011 Add bounded batch S Configured
concurrency concurrency
ceiling is
respected

OUTBOX-012 Implement atomic M Concurrent
PostgreSQL claiming dispatchers do
not claim the
same active
lease

OUTBOX-013 Add lease expiry S Abandoned claims
and recovery become eligible
after expiry

OUTBOX-014 Add claim ownership S Stale dispatcher
checks cannot overwrite
a newer claim's
outcome

OUTBOX-015 Add dead-letter S Quarantined rows
persistence and retain
inspection diagnostic
metadata

OUTBOX-016 Add consumer S Duplicate event
inbox/idempotency IDs do not
support repeat durable
side effects

OUTBOX-017 Add dispatcher M Mixed-batch,
integration tests concurrency and
crash-recovery
scenarios pass

OUTBOX-018 Add metrics and S Backlog,
structured logs failures,
retries and
latency are
observable
---------------------------------------------------------------------------;

### Suggested implementation order

1. OUTBOX-001 through OUTBOX-006: contracts and routing.
2. OUTBOX-007 through OUTBOX-011: isolated dispatch and bounded
   concurrency.
3. OUTBOX-012 through OUTBOX-014: safe multi-worker claiming and
   recovery.
4. OUTBOX-015 and OUTBOX-016: quarantine and consumer idempotency.
5. OUTBOX-017 and OUTBOX-018: integration verification and
   observability.

## 19. Coding-agent task prompt template

Use a narrowly scoped prompt for each task:

```text
Implement task OUTBOX-00X only.

Context:
We are implementing a PostgreSQL transactional outbox for a
TypeScript/NestJS agent runtime. The outbox must isolate failures
per event so unsupported or failing rows cannot block valid rows.

Scope:
- Implement only the named task and its directly required tests.
- Follow existing project conventions and inspect current interfaces
  before changing files.
- Do not redesign unrelated modules or add infrastructure.
- Do not introduce Kafka or another broker.

Requirements:
- Preserve the event type and version contract.
- Keep PostgreSQL as the durable source of truth.
- Make failure outcomes explicit.
- Do not silently discard events.

Tests:
- Add unit tests for success and failure boundaries.
- Add regression coverage for the task's acceptance criteria.
- Run the relevant test suite and report the exact result.

Deliver:
1. Files changed.
2. Behaviour implemented.
3. Tests added and commands run.
4. Known limitations.
5. Any schema migration required.

Stop if implementation requires changing a contract outside this task.
Explain the dependency and request review rather than expanding scope.
```

## 20. Definition of done

The outbox dispatcher is ready for MVP when:

- [ ] Events are written in the same PostgreSQL transaction as the
      domain changes that produce them.
- [ ] Every event has a stable ID, type and version.
- [ ] Handlers are registered by event type and version.
- [ ] Unsupported types and versions are quarantined without stopping
      the batch.
- [ ] Invalid envelopes and payloads are isolated to their own rows.
- [ ] Transient failures are retried with backoff and jitter.
- [ ] Handler concurrency is bounded.
- [ ] Rows are claimed atomically across dispatcher instances.
- [ ] Expired claims can be recovered.
- [ ] Stale claim owners cannot overwrite newer outcomes.
- [ ] Consumers deduplicate repeated event delivery.
- [ ] Dead-letter events can be inspected and deliberately
      reprocessed.
- [ ] Logs and metrics make backlog and failure causes visible.
- [ ] The mixed-batch and concurrent-dispatch integration tests pass.

## 21. MVP versus later enhancements

### MVP

- PostgreSQL transactional outbox.
- Versioned event envelope.
- Handler registry and router.
- Per-row error isolation.
- Bounded concurrency.
- Atomic row claiming and leases.
- Retry scheduling.
- Dead-letter storage.
- Consumer idempotency.
- Basic logs and metrics.

### Later

- Administrative dead-letter management UI.
- Event replay tooling with audit trails.
- Per-tenant or per-event-type rate limits.
- Aggregate partitioning and strict ordering.
- Schema upcasters for old event versions.
- External broker publication when scale or integration needs justify
  it.
- Dedicated dispatcher pools for high-volume event categories.

Do not add these later capabilities until measured operational
requirements justify them.

## 22. Final recommendation

Implement the outbox as a small, durable delivery subsystem rather than
a large event-platform project.

The most important implementation choices are:

1. Resolve handlers by exact event type and version.
2. Treat unsupported events as isolated quarantine outcomes.
3. Catch and classify errors per row.
4. Claim rows atomically with recoverable leases.
5. Bound concurrency.
6. Design for at-least-once delivery and idempotent consumers.
7. Keep PostgreSQL authoritative even if Redis/BullMQ is used to wake
   dispatchers.

With these controls, an unsupported row becomes an observable,
recoverable operational issue---not a reason for the entire outbox queue
to stop progressing.
