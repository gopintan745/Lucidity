# Lucidity Agentic Runtime

## Incremental Implementation Roadmap

**Status:** Working implementation plan  
**Version:** 1.0  
**Date:** 1 December 2026  
**Audience:** Product owner, reviewers, and coding agents

## 1. Purpose and assumptions

This roadmap converts the agreed architecture into a sequence of small, independently reviewable implementation tasks. Each task has one responsibility, a bounded file or package area, an observable result, and a focused verification path. A coding agent should receive one task at a time unless tasks are explicitly marked parallelizable.

The plan assumes a single-primary-user MVP with workspace scoping from day one; a NestJS/TypeScript modular-monolith control plane; a reusable TypeScript runtime; provider-neutral model gateway; versioned tool registry including MCP; PostgreSQL/Prisma/pgvector; Redis/BullMQ with a transactional outbox; object storage; Python/FastAPI document processing; Next.js UI; a paired local daemon; ephemeral cloud Docker workers; and OpenTelemetry plus Langfuse. PostgreSQL is authoritative. Queue contents, embeddings, and caches are reconstructible derived state. Coding and academic research are the first two profiles over the same runtime.

The roadmap makes no assumption that previous documents are present on another machine. The project specifications reviewed for this plan describe UUID identifiers, UTC timestamps, tenant/workspace scope, immutable agent/tool versions pinned to runs, idempotent events, lease fencing, scoped artifacts, explicit human approvals, and no silent local-to-cloud rerouting. Resolve deployment-specific choices such as model/provider, embedding model/dimension, object-store implementation, authentication method, supported operating systems, and exact package manager in small ADR/configuration tasks before they become migration constraints.

## 2. Execution rules for coding-agent tasks

### Task sizing

- XS: a focused contract, migration, adapter slice, or test; usually one to three files and a reviewable diff.
- S: a narrow vertical slice across a few files in one package or one explicitly named integration seam.
- M: a bounded milestone workflow with a demonstrable result. Split it further before assigning if it mixes independent responsibilities. M is not permission to implement an entire subsystem.
- Every task states inputs, allowed scope, responsibility, output, acceptance checks, and required tests. No task is complete based only on compiling or on an agent report.
- Prefer one public contract and one concrete path over generic abstractions with no caller. Keep adapters replaceable behind the contract that is actually used.
- Update only the owning module's tables and APIs. Cross-module work calls the owning service or consumes its event.
- Persist state before dispatch. Treat delivery as at-least-once; make handlers idempotent. Never rely on Redis as the only copy of durable work.
- Add one failure-path test alongside the happy path for stateful or security-sensitive work. Use fake providers and deterministic fixtures for unit tests.
- Run the narrowest relevant tests first, then the package suite. Report exact commands/results, changed files, known gaps, and any migration or configuration impact.
- Do not smuggle in broad cleanup, dependency upgrades, additional frameworks, microservices, Kubernetes, open-ended planners, or multi-agent delegation.

### Standard task record

Each implementation ticket should copy this structure:

| Field            | Required content                                                           |
| ---------------- | -------------------------------------------------------------------------- |
| ID / title       | Stable roadmap ID and one-responsibility verb phrase                       |
| State / owner    | Todo, in progress, review, blocked, done; person or agent                  |
| Priority / size  | P0–P3 and XS/S/M                                                           |
| Depends on       | Task IDs; list none if independent                                         |
| Inputs           | Existing contracts, fixtures, config or API shape                          |
| Scope            | Exact package/files allowed; explicitly name prohibited neighboring areas  |
| Result           | Observable code, migration, docs, or artifact                              |
| Acceptance       | Deterministic behavior and edge conditions                                 |
| Tests            | Unit, integration, contract, and/or manual checks required                 |
| Commands         | Exact package test/build/lint commands and required service fixtures       |
| Contract owner   | Owning contract document/section and downstream consumers                  |
| Code/schema      | Owning package, repository/service, Prisma model/migration, test locations |
| Debug checkpoint | First seam to inspect if the check fails                                   |
| Evidence         | PR, test output, screenshots or trace/run ID                               |

When a task changes an API, event, state transition, queue envelope, persistence owner, or recovery rule, update its contract owner and downstream task dependencies in the same change. A proposed architecture document is not implementation evidence; mark behavior implemented only when the listed tests pass.

## 3. Dependency map and delivery strategy

```text
M0 Repository/bootstrap
 └─ M1 Domain contracts and state machines
     ├─ M2 Persistence and migrations
     │   ├─ M3 API and durable event reads ──────────┐
     │   ├─ M4 Runtime loop and checkpoints          │
     │   └─ M5 Model gateway                         │
     ├─ M6 Tool registry and built-in tools          │
     ├─ M7 Policy and approvals                      │
     ├─ M8 Local daemon/worker                        │
     ├─ M9 Cloud worker                               │
     └─ M10 Artifacts, documents, retrieval           │
 M3 + M4 + M5 + M6 + M7 + M8 => M11 Coding profile ──┤
 M5 + M6 + M7 + M10          => M12 Research profile ┤
 M2 + M10                     => M13 Explicit memory  │
 M3–M13                       => M14 Observability/eval
 M7–M14                       => M15 Security hardening
 M8–M15                       => M16 Deployment/MVP release
 M16                          => M17 Extensibility (later)
```

M2-10/M2-11 are prerequisites only for milestones that require generic outbox handlers or multi-destination event delivery. M3 SSE reads durable PostgreSQL events; M3-02 uses the `run.queued` outbox intent and M2-08 run publisher. Do not make generic event delivery an implicit M3 dependency.

The true critical path for the first demonstrable run is M0 → M1 → M2 → M3/M4 → M5 → M6 → M7 → one worker path (M8 local-first) → M11 coding profile → M14 basic telemetry → M15 minimum security → M16. Cloud execution, research ingestion, and memory can proceed in parallel after their contracts and prerequisites are stable, but they are not required to prove the first local coding loop. Do not advertise hybrid completion until both placement paths, transfer policy, event visibility, and recovery are verified.

**Parallelizable after M1:** persistence migration design and API schemas can proceed with contract fixtures; model adapter scaffolding and built-in tool schemas can proceed against interfaces; UI shell can proceed against a checked-in API fixture; Python extraction can proceed against the artifact/document contract. Integration is gated by contract tests, not assumptions exchanged in chat.

## 4. Milestone index and gates

| Milestone | Phase             | Objective                                            | Gate                                                                 |
| --------- | ----------------- | ---------------------------------------------------- | -------------------------------------------------------------------- |
| M0        | MVP foundation    | Reproducible monorepo and local development loop     | Clean checkout starts and lint/typecheck pass                        |
| M1        | MVP foundation    | Stable domain contracts, errors, and lifecycle rules | State transitions and schemas have tests and versioning rules        |
| M2        | MVP foundation    | Durable scoped persistence and outbox                | Clean migration + restart/rebuild proof                              |
| M3        | MVP control plane | Task API and resumable event stream                  | API contract tests; persisted events replay by cursor                |
| M4        | MVP runtime       | Bounded, resumable generic agent loop                | Fake-model run completes, pauses, resumes, cancels deterministically |
| M5        | MVP runtime       | Provider-neutral model gateway                       | Adapter contract passes stream/error/tool/usage fixtures             |
| M6        | MVP runtime       | Versioned tool registry and safe dispatch            | Schema, version, timeout, output bounds verified                     |
| M7        | MVP runtime       | Policy decisions and action-bound human approvals    | Deny/allow/approval and expiry/replay cases pass                     |
| M8        | MVP execution     | Local daemon and scoped worker                       | Paired daemon executes only allowed local workspace jobs             |
| M9        | MVP hybrid        | Isolated cloud worker path                           | Cloud run works from staged references with no host mount            |
| M10       | MVP capability    | Artifacts, document processing, and retrieval        | Ingest-to-cited-chunk retrieval round trip works                     |
| M11       | MVP agent         | Coding profile                                       | Scoped coding task produces inspectable patch/result                 |
| M12       | MVP agent         | Academic research profile                            | Source-backed synthesis includes traceable locators                  |
| M13       | MVP capability    | Explicit, scoped, provenance-bearing memory          | Promotion, retrieval, expiry, and deletion are testable              |
| M14       | MVP quality       | OTel/Langfuse, evaluations, and debug views          | Correlated trace and repeatable baseline evaluation                  |
| M15       | MVP safety        | Security and reliability hardening                   | Abuse, isolation, egress, recovery, and data-scope checks pass       |
| M16       | MVP release       | Personal deployment and operations                   | Install, backup, restore, upgrade, and rollback runbook verified     |
| M17       | Later             | Extensibility driven by observed need                | ADR with trigger/evidence before each expansion                      |

## 5. Task roadmap

Task notation: `ID (dependencies; priority; size)`. Priority: P0 blocks the first safe MVP path, P1 MVP capability, P2 quality/later MVP, P3 optional later work. Each workflow has a local verification section and a milestone gate; tasks inherit these tests unless their row specifies a more focused result.

### M0 — Repository and bootstrap

**Objective:** Make every later change reproducible in a documented workspace.  
**Prerequisites:** None. **Expected output:** package layout, pinned tooling, CI checks, local compose profile, contributor instructions.  
**Suggested boundaries:** root manifests/config; `apps/api`, `apps/web`, `apps/worker`, `apps/daemon`, `services/document-processor`, `packages/contracts`, `packages/runtime`, `packages/tooling`; `infra/dev`; `.github/workflows` (or equivalent CI).

| Task  | Input → one responsibility → expected result                                                                                                  | Depends / priority / size |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M0-01 | Architecture decisions → choose workspace layout and package manager → documented directory map and package ownership                         | none; P0; S               |
| M0-02 | Supported runtimes → pin Node, Python, package manager, formatting/lint/type tools → version files and scripts                                | M0-01; P0; XS             |
| M0-03 | Empty package map → create package manifests and workspace wiring only → all packages resolve without feature code                            | M0-01,02; P0; S           |
| M0-04 | Required quality checks → add formatter/linter/typecheck baseline and CI workflow → checks run on clean checkout                              | M0-02,03; P0; S           |
| M0-05 | Service list → add local Compose for Postgres with pgvector, Redis, and S3-compatible object store → health checks and persistent dev volumes | M0-01; P0; S              |
| M0-06 | Developer setup assumptions → write setup, start/stop, reset-safe, and troubleshooting guide → new contributor can start services             | M0-04,05; P1; XS          |
| M0-07 | Secret boundary → add example environment file and config validation with no real credentials → missing config fails clearly                  | M0-03; P0; XS             |

**Tests/manual:** CI lint/typecheck on a clean checkout; validate Compose health endpoints; start API placeholder and web placeholder; confirm example env contains placeholders only. **Debug checkpoint:** inspect toolchain versions before service logs; inspect Compose health before application boot. **Failure modes:** floating tool versions, local port collisions, services marked ready before extensions initialized. **Gate:** documented one-command startup, clean install, health checks, formatting/lint/typecheck green.

### M1 — Domain foundation and contract package

**Objective:** Freeze the smallest shared vocabulary and lifecycle invariants before implementation branches diverge.  
**Prerequisites:** M0-01 to M0-03. **Output:** versioned TypeScript contracts, JSON schemas, transition tables, errors, fixtures.  
**Boundaries:** `packages/contracts/src/{ids,task,run,step,event,tool,worker,artifact,approval,model,error}`; contract tests only.

| Task  | Input → responsibility → expected result                                                                                               | Depends / priority / size |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M1-01 | Agreed entity list → define branded UUID and UTC timestamp helpers → no domain-specific storage dependency                             | M0-03; P0; XS             |
| M1-02 | Task/run lifecycle table → encode statuses and legal transitions → transition function rejects invalid edges                           | M1-01; P0; S              |
| M1-03 | Task/run IDs and limits → define create/run input and immutable resolved profile/policy snapshot contracts → schema-valid fixtures     | M1-01; P0; S              |
| M1-04 | Event envelope requirements → define versioned event ID, sequence, scope, timestamp, type, bounded data → serialization contract       | M1-01; P0; S              |
| M1-05 | Tool registry requirements → define versioned tool descriptor, schemas, capabilities, risk, timeout, idempotency → stable registry DTO | M1-01; P1; S              |
| M1-06 | Worker flow → define job envelope, lease, fencing token, event/result messages → protocol version explicitly required                  | M1-01,04; P0; S           |
| M1-07 | Approval action → define digest-bound request, expiry, decision, actor, audit record → cannot approve a changed action                 | M1-01,04; P0; S           |
| M1-08 | Shared error cases → define typed retryability, safe message, correlation metadata → API/runtime do not parse error text               | M1-01; P1; XS             |
| M1-09 | Contract examples → add JSON Schema/TS parity fixtures for task, event, tool, worker, approval → malformed and valid samples           | M1-02–08; P0; S           |

**Test setup:** contract tests live under `packages/contracts/test`, use Node's built-in test runner, and import only the built package output. Run them with `pnpm --filter @lucidity-runtime/contracts test` or as part of `pnpm test`. The test suite is staged with the roadmap: M1-01/M1-02 have executable helper and transition cases now; M1-03–M1-08 add focused contract tests as each DTO exists; M1-09 adds the JSON Schema/TypeScript parity fixture suite.

**Test cases:** transition table property/unit tests must cover every documented legal edge, every terminal-state rejection, and stable invalid-transition errors. Each schema contract requires positive and negative fixtures, including missing required fields, invalid branded values, unbounded data, and unsupported versions. Compatibility tests must reject absent or unsupported protocol/schema versions and accept only explicitly supported versions. Contract tests must not require PostgreSQL, Redis, Garage, or neighboring packages.

**Manual checkpoint:** from a clean checkout, run `pnpm install --frozen-lockfile`, `pnpm --filter @lucidity-runtime/contracts test`, `pnpm format:check`, `pnpm lint`, and `pnpm typecheck`. Inspect the generated contract package output, verify a legal task/run transition, verify an invalid transition is rejected, and confirm the fixture set contains no credentials or unbounded payloads. Record the exact package/tool versions if a failure occurs.

**Debug checkpoint:** verify Node/pnpm versions and the lockfile before inspecting test output; inspect the contracts package build output before inspecting consumers; compare serialized fixtures to their schema before debugging downstream code; for a lifecycle failure, compare the requested edge against the transition table before inspecting callers. Check for circular imports, `any` in public DTOs, missing protocol/schema versions, and oversized payloads.

**Failure modes:** circular package imports, `any` in public DTOs, non-versioned event changes, oversized unbounded payloads, tests importing source through an application alias, and lifecycle tests that cover only happy paths. **Gate:** downstream packages consume contracts without copying types; transition, schema, fixture, and compatibility checks pass.

### M2 — PostgreSQL persistence, Prisma, and outbox

**Objective:** Persist the minimum durable task/run/event/job record with workspace scope and safe dispatch.  
**Prerequisites:** M0, M1. **Output:** initial Prisma schema, SQL migration(s), repositories owned by modules, outbox dispatcher skeleton.  
**Boundaries:** `apps/api/prisma`, module-owned repositories and integration tests; raw SQL only for unsupported PostgreSQL features.

| Task  | Input → responsibility → expected result                                                                                                                                                       | Depends / priority / size |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M2-01 | Scope rules → model tenant/workspace/project and ownership constraints → workspace-owned rows carry or derive authorized scope                                                                 | M1-01; P0; S              |
| M2-02 | M1 task/run statuses → add task/run tables and indexes → schema represents immutable run attempt and placement                                                                                 | M2-01; P0; S              |
| M2-03 | Event contract → add append-only run-event table with unique run sequence and event ID → duplicate writes rejected idempotently                                                                | M2-02; P0; S              |
| M2-04 | Runtime recovery need → add checkpoint/step records with version and content reference → checkpoint can be loaded by run                                                                       | M2-02; P0; S              |
| M2-05 | Dispatch boundary → add outbox table and transaction helper → domain state and dispatch intent commit together                                                                                 | M2-02; P0; S              |
| M2-06 | Module ownership map → implement repositories for task/run/step/checkpoint/event/outbox only → services are sole table write path                                                              | M2-02–05; P0; M           |
| M2-07 | Clean database → add migrate/seed scripts for development fixtures → repeated reset and migrate are deterministic                                                                              | M2-01–06; P0; XS          |
| M2-08 | Outbox records → implement bounded polling publisher and idempotent mark-published behavior → crash after publish can republish safely                                                         | M2-05,06; P0; S           |
| M2-09 | Redis empty/lost scenario → restore never-claimed queued run jobs from durable `run.queued` intent → repeat/concurrent repair converges without creating a generation or reviving claimed work | M2-08; P1; S              |
| M2-10 | Generic event delivery contract → define destination ownership, per-destination state, retry/dead-letter and idempotency contracts → no consumer can mark another consumer's delivery done     | M2-05,06; P1; S           |
| M2-11 | Generic outbox delivery → implement typed, fault-isolated, bounded handler dispatch against the M2-10 contract → one bad row cannot block later rows                                           | M2-10; P1; M              |

#### M2 queue and reconciliation definitions

The implemented publisher is specifically the BullMQ run-job publisher, not a general domain-event router. The generic fault-isolated dispatcher remains a separate proposed design and is tracked by M2-10/M2-11.

| Term                         | Definition                                                                                                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run-dispatch outbox row**  | An outbox row with aggregate type `run` and event type `run.queued`. The M2-08 scan selects only these rows; unrelated event types are not consumed or marked published by this publisher.                                                                     |
| **Unpublished run intent**   | `published_at IS NULL`. The publisher enqueues the stable run/generation job before marking the row published. A crash after Redis accepts the job but before PostgreSQL records publication may retry with the same job ID (at-least-once delivery).          |
| **Never-claimed queued run** | A run with status `QUEUED`, no `WorkerLease` history, and a durable `run.queued` outbox intent. This is the only run state M2-09 currently repairs; it is restoration of an existing intent, not a new execution decision.                                     |
| **Lease history**            | Any durable lease row for the run, including released or expired leases. M2-09 excludes such runs. Expired `PROVISIONING`/`RUNNING` runs return `recovery-deferred`; generation/fencing do not advance.                                                        |
| **Stable job ID**            | Deterministic for `run_id` plus `dispatch_generation`. Republish/reconciliation of the same intent uses the same ID; M2-09 never creates a generation.                                                                                                         |
| **Queue job present**        | A BullMQ job with that ID exists. Current behavior treats retained waiting, active, completed, or failed jobs as present. A failed retained job has no automatic retry/replacement policy yet; define that with durable retry semantics before broad recovery. |
| **Repeat reconciliation**    | Against unchanged PostgreSQL and Redis state, repeat passes do not change run status, dispatch generation, fencing token, or logical job ID. Multiple reconcilers may race to add the same stable ID; PostgreSQL remains authoritative.                        |

**Verified M2-09 slice acceptance:**

1. Reconcile only `QUEUED` runs with no lease history and a durable `run.queued` intent; missing intent is an explicit per-run error.
2. Restore a missing BullMQ job from PostgreSQL using its existing generation and deterministic ID. Do not mutate run state or fencing/generation.
3. Mark unpublished intents only after enqueue acknowledges; enqueue failures leave them unpublished for a later pass.
4. Repeated publication/reconciliation and duplicate delivery use the same job ID; the worker creates at most one lease for that generation.
5. Any run with lease history, including an expired lease, is excluded from queued-run reconciliation. In-progress recovery remains deferred.
6. Only run-dispatch intents are polled; unrelated outbox event types remain untouched and cannot block the run queue.
7. Concurrent/repeated reconciliation converges to the same run state and logical job ID.

**Required M2-09 tests:** unpublished run intent publishes and marks; enqueue failure stays unpublished; publish retry reuses stable ID; published-but-missing queued job is restored; repeated reconciliation is stable; concurrent reconcilers converge on one job; bounded keyset pages reach later queued runs; active and released/expired lease history is excluded; missing intent is surfaced while other rows still progress; an orphan outbox intent remains unpublished and raises an integrity error; unrelated outbox types remain unpublished and do not enter the run publisher batch; duplicate delivery creates one lease; expired in-progress lease is explicitly deferred without generation/fencing mutation. Use disposable PostgreSQL and Redis; use controlled database timestamps for lease expiry.

**Deferred recovery acceptance:** `PROVISIONING`/`RUNNING` recovery, expired-lease generation advancement, checkpoint compatibility, retry/budget exhaustion, policy/placement re-evaluation, and worker-protocol compatibility are not implemented or verified. Do not report full Redis-loss recovery complete until these durable inputs and transitions have dedicated tests. The injected worker handler also has no concrete runtime/result lifecycle yet; successful completion must durably update run state and release/finalize its lease coherently before recovery can be considered complete.

**Contract-to-code evidence for the current queue slice:** run-intent repository/publisher and BullMQ reconciliation live under `apps/api/src/modules/outbox`; worker claim/fencing lives under `apps/worker/src`; Prisma schema/migrations and API PostgreSQL+Redis integration tests live under `apps/api/prisma`; worker lease integration tests live under `apps/worker/test`. Run `pnpm --filter @lucidity-runtime/api test:integration` and `pnpm --filter @lucidity-runtime/worker test:integration` against disposable PostgreSQL/Redis. A change to run eligibility, envelope, or delivery ownership must update this section, the owning contract in [Interface-and-Domain-Specification.md](./Interface-and-Domain-Specification.md), and the storage/recovery rules in [Database-Vector-Persistence-Strategy.md](./Database-Vector-Persistence-Strategy.md).

The bounded reconciliation page cursor is currently process-local. A restart returns scanning to the oldest page; continued periodic operation reaches later pages, but a durable cursor is needed if repeated restarts must guarantee progress through a backlog.

#### Generic outbox follow-up

M2-10 must first decide whether each outbox row has one destination or requires independent per-destination delivery records. Do not let multiple consumers share `published_at` as if it represented all destinations. M2-11 owns exact type+version routing, payload validation, bounded concurrency, per-row retry/quarantine/dead-letter outcomes, idempotency, and mixed-batch tests; follow the proposal in [fault_isolated_outbox_event_dispatch.md](./fault_isolated_outbox_event_dispatch.md), which is design, not implementation evidence.

### M3 — API, task lifecycle, and SSE events

**Objective:** Let a client create, inspect, cancel, and follow a task through persisted events.  
**Prerequisites:** M1, M2. **Output:** versioned REST endpoints and resumable SSE contract.  
**Boundaries:** `apps/api/src/modules/{tasks,events}` and generated/open API schema; no model or worker logic here.

| Task  | Input → responsibility → expected result                                                                                                        | Depends / priority / size  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| M3-01 | Create-task DTO → validate profile, placement, budgets and scope → invalid values return stable 4xx problem response                            | M1-03; P0; S               |
| M3-02 | Valid request and policy stub → create task/run plus initial persisted event and `run.queued` dispatch intent atomically → returns taskId/runId | M2-06, M2-08, M3-01; P0; S |
| M3-03 | Task/run repositories → implement task detail/status query → response excludes internal secrets and object keys                                 | M2-06; P0; XS              |
| M3-04 | Run lifecycle contract → implement cancel request and idempotency → cancellation event persists exactly once                                    | M1-02, M2-06; P0; S        |
| M3-05 | Persisted event stream → expose SSE with event cursor and bounded replay → reconnect resumes after last event ID                                | M2-03; P0; S               |
| M3-06 | API schema → publish OpenAPI and generated request/response fixtures → contract diff visible in review                                          | M3-01–05; P1; XS           |
| M3-07 | Browser/API consumer needs → add minimal health/readiness endpoints → readiness reflects DB and queue dependency state                          | M0-03; P1; XS              |

**Tests:** HTTP contract tests for valid/invalid requests, authorization scope, cancel idempotency, cursor boundaries, SSE reconnect, event ordering. **Manual:** create a task; reconnect SSE from a copied event ID; compare sequence to DB. **Debug checkpoint:** response validation → service transaction → saved event sequence → SSE cursor. **Failure modes:** SSE from in-memory events only, cursor off by one, leaked stack traces. **Gate:** client can reconstruct current task state and event history using only API and cursor.

### M4 — Generic bounded runtime and checkpoint loop

**Objective:** Execute a provider/tool-independent loop using injected dependencies and enforce limits outside model instructions.  
**Prerequisites:** M1, M2; M3 event publisher interface. **Output:** start/resume/cancel runtime with fake adapters.  
**Boundaries:** `packages/runtime`; no NestJS, Prisma, provider SDK, or profile-specific branching in core loop.

| Task  | Input → responsibility → expected result                                                                                                       | Depends / priority / size |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M4-01 | Runtime contract → define dependency ports and `RunInput`/`RunResult` → package compiles independently                                         | M1; P0; S                 |
| M4-02 | Existing model/tool fakes → implement one iteration state machine → emits model-request and assistant-result events                            | M4-01; P0; S              |
| M4-03 | Limits contract → enforce max steps, wall time, tool calls, optional token budget → deterministic typed stop reason                            | M4-02; P0; S              |
| M4-04 | Tool-call response fixture → validate tool call shape before dispatch → malformed call fails without invocation                                | M1-05, M4-02; P0; XS      |
| M4-05 | Checkpoint contract → persist conversation cursor and completed step after each committed action → resume starts after last committed step     | M2-04, M4-02; P0; S       |
| M4-06 | Cancel signal → make loop observe cancellation between awaits and before tool invocation → no next side effect after cancel                    | M3-04, M4-02; P0; S       |
| M4-07 | Approval-needed result → runtime pauses with pending action reference → resume requires approved action and fresh policy check                 | M1-07, M4-05; P0; S       |
| M4-08 | Deterministic fake dependencies → add golden run fixtures for success, tool failure, timeout, budget, resume, cancel → stable regression suite | M4-02–07; P0; S           |

**Tests:** unit tests for each state transition; interruption/restart integration test; duplicate resume; no-tool-call-on-invalid/denied action. **Manual:** run fake profile and inspect ordered event/checkpoint sequence. **Debug checkpoint:** replay fixture with fake clock/model before using live integrations. **Failure modes:** checkpoint after side effect but before recording result; uncaught abort signal; unbounded model iteration. **Gate:** same fixture yields same state/result; limits and recovery are externally enforced.

### M5 — Model gateway and provider adapter

**Objective:** Normalize one real provider behind a stable gateway and keep provider-specific behavior at the edge.  
**Prerequisites:** M1, M4. **Output:** typed model request/response/stream, first adapter, fake gateway.  
**Boundaries:** `packages/model-gateway`; provider SDK only in `adapters/<provider>`.

| Task  | Input → responsibility → expected result                                                                                     | Depends / priority / size |
| ----- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M5-01 | Runtime needs → finalize normalized request/response and capability contracts → no provider types in public contract         | M1, M4-01; P0; S          |
| M5-02 | Recorded deterministic fixtures → implement fake adapter with stream chunks, usage, tool calls, errors → test has no network | M5-01; P0; XS             |
| M5-03 | Selected first provider → implement auth/config validation and one non-streaming call → normalized output                    | M5-01; P0; S              |
| M5-04 | Provider stream fixtures → normalize chunk ordering, finish reason, usage and cancellation → one event format                | M5-03; P1; S              |
| M5-05 | Provider errors → classify retryable, rate-limit, invalid request, policy and unknown → bounded safe error mapping           | M5-03; P0; XS             |
| M5-06 | Capability metadata → expose tool-call/JSON-mode/context-limit support → runtime avoids unsupported request options          | M5-01,03; P1; XS          |
| M5-07 | Secret policy → redact request logs and exclude credentials from traces → test sentinel secret never appears                 | M5-03; P0; XS             |
| M5-08 | Contract fixtures → run shared adapter suite against fake and configured provider → consistent behavior report               | M5-02–07; P0; S           |

**Tests:** adapter contract suite, stream ordering/cancel, malformed tool call, retry classifier, secret-redaction sentinel. **Manual:** one opted-in live call in development; verify trace has IDs/usage but no secret. **Debug checkpoint:** fake fixture → raw provider response in local-only debug mode → normalized result. **Failure modes:** retrying nonretryable requests, hidden provider-specific fields escaping abstraction, stream usage omitted. **Gate:** runtime consumes only normalized gateway; provider failure is typed and safe.

### M6 — Versioned tool registry and safe dispatch

**Objective:** Resolve exact tool versions, validate arguments, authorize before invocation, and bound results.  
**Prerequisites:** M1, M4, M5. **Output:** registry, dispatcher, initial read-only tools.  
**Boundaries:** `packages/tools`, tool-owned adapters and schemas; registry owns metadata but not profile prompt logic.

| Task  | Input → responsibility → expected result                                                                                                        | Depends / priority / size |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M6-01 | Tool descriptor contract → implement in-memory registry with exact id/version lookup → unknown version fails closed                             | M1-05; P0; XS             |
| M6-02 | Registered input/output schemas → validate request and result → structured validation error and no invocation on bad input                      | M6-01; P0; S              |
| M6-03 | Invocation metadata → add timeout, cancellation, idempotency and bounded output wrapper → oversized result is truncated/referenced              | M6-02; P0; S              |
| M6-04 | Policy port → dispatcher calls authorization before handler → policy denial produces no side effect                                             | M4-01, M7-01; P0; S       |
| M6-05 | Local workspace capability → implement read-only list/read-file tools with allowlisted root and path traversal defense → no access outside root | M6-03; P0; S              |
| M6-06 | Shell capability design → implement command tool only behind sandbox port and explicit command policy → no direct API host shell                | M6-03, M8-01; P1; M       |
| M6-07 | MCP protocol boundary → add one MCP client adapter through same registry/validation path → remote metadata is untrusted                         | M6-01–04; P2; M           |
| M6-08 | Tool invocation contract → persist status, version, bounded input/output references and timing → audit trace correlates to run/step             | M2; M6-03; P1; S          |

**Tests:** schema contract, timeout, duplicate idempotent invocation, path traversal, symlink escape, denied no-side-effect, oversized output. **Manual:** invoke read-only tool against temp fixture and verify outside path rejected. **Debug checkpoint:** resolve version → validate input → policy decision → handler → output validation/persistence. **Failure modes:** using latest tool version on resume, output contains secrets, timeout does not stop subprocess. **Gate:** all execution paths go through registry; no direct arbitrary host execution from control plane.

### M7 — Policy engine and human approvals

**Objective:** Make placement, data egress, capabilities, budgets, and sensitive actions explicit decisions with auditable approvals.  
**Prerequisites:** M1, M2, M3-04, M4. **Output:** deterministic policy decisions, approval persistence and API.  
**Boundaries:** `apps/api/src/modules/{policy,approvals}` and pure policy package; do not embed policy in UI or model prompts.

| Task  | Input → responsibility → expected result                                                                                                  | Depends / priority / size |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M7-01 | Run snapshot/tool capability → implement pure allow/deny/approval evaluator → same input always yields same decision/reasons              | M1; P0; S                 |
| M7-02 | Placement values → enforce local-only, cloud-only, hybrid and data residency constraints → no silent fallback                             | M7-01; P0; S              |
| M7-03 | Risk/capability rules → classify actions requiring approval → decision includes action digest, reason, expiry                             | M7-01; P0; S              |
| M7-04 | Approval contract → persist request and audit event transactionally → digest/version/scope/expiry immutable                               | M2, M3; P0; S             |
| M7-05 | User decision DTO → accept approve/deny only for pending unexpired digest → duplicate or stale decision rejected idempotently             | M7-04; P0; S              |
| M7-06 | Runtime pause state → resume after approval only if action digest, policy snapshot and worker lease remain valid → otherwise reevaluate   | M4-07, M7-05; P0; S       |
| M7-07 | Policy fixtures → add adversarial cases for cloud transfer, network, credentials, write access, expired approval → no prompt-based bypass | M7-01–06; P0; S           |

**Tests:** pure decision table; DB concurrency on approval decision; expired/modified digest; local-only daemon loss; approved action reauthorization; API actor scope. **Manual:** request a write/network action; inspect readable approval; change action and show old approval is invalid. **Debug checkpoint:** snapshot inputs → decision reason → stored digest → resume validation. **Failure modes:** approval bound only to tool name, stale policy reuse, user-facing success before durable decision. **Gate:** every high-impact action has deterministic policy and auditable, expiring, action-bound approval.

### M8 — Local daemon and local worker

**Objective:** Run scoped jobs against user-approved folders while keeping the daemon an outbound, narrow broker rather than a remote shell.  
**Prerequisites:** M1, M2, M4, M6, M7. **Output:** pairing, heartbeat, lease, local workspace access, Docker sandbox bridge.  
**Boundaries:** `apps/daemon`, `apps/worker` shared protocol; daemon sees only paired roots; control plane never receives arbitrary filesystem paths.

| Task  | Input → responsibility → expected result                                                                                                                         | Depends / priority / size |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M8-01 | Threat boundary → specify daemon permissions and Docker sandbox port → no Docker socket exposed to API                                                           | M1-06; P0; S              |
| M8-02 | Pairing secret flow → implement one-time pairing, device identity, revocation → credential rotation tested                                                       | M7; P0; S                 |
| M8-03 | Worker protocol → implement heartbeat and capability advertisement → server sees health and protocol version                                                     | M2, M8-02; P0; S          |
| M8-04 | Existing PostgreSQL lease/fencing foundation → bind claims/renewal/release to authenticated worker identity and protocol eligibility → stale token cannot commit | M2, M8-03; P0; S          |
| M8-05 | Job envelope → daemon polls/streams eligible jobs outbound → no inbound arbitrary command endpoint                                                               | M8-04; P0; S              |
| M8-06 | Workspace allowlist → register explicit roots and resolve paths safely → access outside approved root impossible                                                 | M6-05, M8-02; P0; S       |
| M8-07 | Docker boundary → run one fixed sandbox image as non-root with read-only root and resource limits → only scoped workspace mount                                  | M8-01,06; P0; M           |
| M8-08 | Common worker adapter → call runtime with scoped dependencies; persist fenced result/status/events and finalize lease coherently → protocol contract passes      | M4, M8-03–07; P0; M       |
| M8-09 | Offline behavior → pause/expire local-only run without cloud reassignment → UI/API shows actionable state                                                        | M7-02, M8-04; P0; S       |

**Tests:** protocol contract, lease fencing, daemon reconnect, revocation, workspace traversal/symlink, container limits, duplicate event. **Manual:** pair device, approve one temp folder, run read-only task, revoke device, confirm next call denied. **Debug checkpoint:** pairing → eligibility → lease/fence → sandbox mount → event acknowledgement. **Failure modes:** ambient host credentials, stale worker writing after lease expiry, daemon reconnect duplicating side effects. **Gate:** local-only run can complete/resume safely and cannot escape allowlisted workspace.

### M9 — Cloud Docker worker and hybrid placement

**Objective:** Execute explicit cloud-eligible work from staged inputs with bounded isolation and no host mounts.  
**Prerequisites:** M1, M2, M7, M8 common protocol, M10 artifact references (staging subset). **Output:** worker image, scheduler eligibility, cloud execution and result return.  
**Boundaries:** `apps/cloud-worker`, deployment image definitions, object-store access service; no database credentials in job container.

| Task  | Input → responsibility → expected result                                                                                                                                      | Depends / priority / size               |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| M9-01 | Threat/egress policy → define cloud worker capability profile → default deny egress and no host mounts                                                                        | M7; P0; S                               |
| M9-02 | Shared job protocol → build minimal non-root worker image → protocol/version health check                                                                                     | M8-01, M0; P1; S                        |
| M9-03 | Eligible run record → schedule cloud job only after policy allows cloud placement → durable dispatch with outbox                                                              | M2, M7; P0; S                           |
| M9-04 | Artifact references → download only short-lived scoped inputs and verify checksum → no broad bucket credentials                                                               | M10-01, M9-01; P0; S                    |
| M9-05 | Worker job → invoke same runtime and upload bounded result manifest → events/results idempotent                                                                               | M4, M9-02–04; P1; M                     |
| M9-06 | Hybrid transfer request → require visible policy decision and audit for each transferred artifact → exact hashes recorded                                                     | M7-02, M9-04; P0; S                     |
| M9-07 | Worker loss → verify checkpoint, retry/budget, policy/placement and protocol eligibility before fencing and resuming; otherwise remain deferred → at-least-once safe behavior | M4-03,05, M7-02,06, M8-04, M9-05; P1; S |

**Tests:** image contract; no DB credential; egress deny; presigned URL scope/expiry; hash mismatch; stale lease; explicit local-to-cloud denial/approval. **Manual:** run cloud-only fixture; inspect transferred hashes and logs; attempt to reach disallowed destination. **Debug checkpoint:** policy placement → outbox/job → artifact authorization → worker result/fence. **Failure modes:** cloud fallback for local-only, broad storage URL, duplicated non-idempotent command. **Gate:** cloud path demonstrably isolated and placement/transfer visible and auditable.

### M10 — Artifacts, Python document processing, and vector retrieval

**Objective:** Store immutable content safely, extract documents with locators, and retrieve scoped evidence with provenance.  
**Prerequisites:** M1, M2, M7. **Output:** artifact manifest service, extraction API, document/chunk schema, lexical and pgvector retrieval.  
**Boundaries:** Nest artifact/document modules; `services/document-processor` for parsing only; embedding adapter separate from storage.

| Task   | Input → responsibility → expected result                                                                                                   | Depends / priority / size |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| M10-01 | Object-store choice/config → implement upload/download abstraction and checksum manifest → object keys private and never public API output | M0, M2; P0; S             |
| M10-02 | Artifact metadata contract → add create/complete/fail lifecycle and scope authorization → bytes immutable after ready                      | M2, M10-01; P0; S         |
| M10-03 | Upload input → enforce MIME, byte size, checksum, archive/path constraints → unsafe file rejected with stable reason                       | M10-01; M15 inputs; P0; S |
| M10-04 | Document contract → persist document and extraction revision metadata → processor/version/checksum recorded                                | M2, M10-02; P1; S         |
| M10-05 | Extraction contract → implement FastAPI health and typed job/result endpoint → metadata-only reference in/out                              | M1, M10-04; P1; S         |
| M10-06 | PDF/text fixtures → extract text with page/section locators and bounded errors → deterministic fixture output                              | M10-05; P1; M             |
| M10-07 | Extraction revision → store bounded chunks with stable IDs, text hashes, locator and workspace/project scope → citations resolve           | M10-04,06; P1; S          |
| M10-08 | Searchable chunks → add Postgres lexical search and scope filters → query cannot cross workspace/project boundary                          | M10-07; P1; S             |
| M10-09 | Chunks + selected embedding provider → generate version-tagged embeddings and persist pgvector → content/model hash supports rebuild       | M10-07; P1; S             |
| M10-10 | Lexical and vector results → implement simple deterministic hybrid rank fusion and provenance output → each hit contains source locator    | M10-08,09; P1; S          |
| M10-11 | Reprocessing/deletion lifecycle → add revision supersession and derived-vector cleanup → old revision retained only by policy              | M10-07–10; P2; S          |

**Tests:** object checksum and authorization; malicious MIME/archive/path/zip-bomb fixtures; parser timeout; extraction locator; lexical/vector scope filter; embedding version mismatch; retrieval provenance. **Manual:** ingest a known PDF, retrieve one known passage, verify page locator and citation. **Debug checkpoint:** upload checksum → processor output → chunk IDs → embedding version → filtered rank. **Failure modes:** orphaned object bytes, prompt injection in extracted text, page locator loss, vectors used across scopes. **Gate:** repeatable ingest-to-retrieval trace with source locators, scoped access, and rebuild path documented.

### M11 — Coding agent profile

**Objective:** Deliver a useful coding workflow on the generic runtime, initially local and scoped.  
**Prerequisites:** M3–M8, M10-01 artifact/patch support. **Output:** versioned coding profile, safe repo tools, patch artifact and inspectable run events.  
**Boundaries:** `packages/agents/coding`; profile must not fork runtime or bypass registry/policy.

| Task   | Input → responsibility → expected result                                                                                          | Depends / priority / size |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M11-01 | Runtime/profile contract → define coding profile schema/instructions/version → resolved profile hash pinned to run                | M1, M4; P0; S             |
| M11-02 | Read-only repo tools → implement status/diff/list/read adapters scoped to selected checkout → no writes                           | M6-05, M8-06; P0; S       |
| M11-03 | Coding task fixtures → add file-edit proposal tool that writes only inside sandbox/worktree → changed files reported              | M8-07; P0; M              |
| M11-04 | Change summary contract → emit patch artifact with base/changed hashes → user can inspect before applying                         | M10-01,02; P0; S          |
| M11-05 | Configured command list → run allowlisted formatter/test commands in sandbox → output/time bounded                                | M6-06, M8-07; P1; M       |
| M11-06 | Run lifecycle → cancel/resume and preserve workspace state by explicit checkpoint/snapshot → no implicit cross-placement transfer | M4, M8; P0; S             |
| M11-07 | Golden coding tasks → add deterministic local repo fixtures for edit, test failure, denied command, cancel → regression cases     | M11-01–06; P0; S          |

**Tests:** temp git repository fixtures; path confinement; diff reproducibility; denied/unlisted command; cancellation; patch hash; profile version pin. **Manual:** ask for a small bounded edit, inspect files/diff, run configured check, reject or accept patch. **Debug checkpoint:** profile resolution → tool list → sandbox file change → patch manifest → command result. **Failure modes:** writes outside checkout, hidden dependency install/network, result claims unsupported by recorded command output. **Gate:** user can inspect exact changes and execution evidence; local-only remains local.

### M12 — Academic research profile

**Objective:** Search permitted sources, retain evidence provenance, and produce claim-linked synthesis.  
**Prerequisites:** M5–M7, M10, M3 event/artifact APIs. **Output:** versioned research profile, source acquisition tools, citation-bearing report.  
**Boundaries:** `packages/agents/research`; web/search connector and document ingestion behind tool contracts.

| Task   | Input → responsibility → expected result                                                                                      | Depends / priority / size |
| ------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M12-01 | Research task contract → define profile output schema for claims, evidence IDs, limitations, bibliography → schema validation | M1, M5; P1; S             |
| M12-02 | Approved source policy → register one academic search provider/tool → results include stable IDs and retrieval time           | M6, M7; P1; M             |
| M12-03 | Source metadata → normalize DOI/URL, authors, title, publication date and license note → deduplication by canonical ID        | M10-04, M12-02; P1; S     |
| M12-04 | Permitted full text → fetch/open document through artifact ingestion → unavailable/blocked source reported accurately         | M10; M12-02; P1; S        |
| M12-05 | Retrieved chunks → assemble context with source locators and evidence IDs → model cannot cite unselected chunk IDs            | M10-10; M12-01; P1; S     |
| M12-06 | Structured model output → validate every claim citation reference and bibliography entry → unsupported ID rejected/flagged    | M12-01,05; P1; S          |
| M12-07 | Research fixtures → add known-source synthesis, missing-source, conflicting-evidence cases → repeatable quality set           | M12-02–06; P1; S          |

**Tests:** provider contract fixtures; canonical source dedupe; unavailable source behavior; citations resolve to stored locators; invented source ID rejected; conflicting evidence retained. **Manual:** run a narrow research question against prepared documents; click citations back to page/section. **Debug checkpoint:** search IDs → fetched artifact → extracted locator → context IDs → validated claims. **Failure modes:** treating search snippets as primary evidence, fabricated bibliography, dropped retrieval timestamps, license/permission ambiguity. **Gate:** report has auditable source chain and limitations; do not claim factual correctness merely from citation presence.

### M13 — Explicit memory and context assembly

**Objective:** Add opt-in retained knowledge with scope, provenance, sensitivity, expiry, and deletion controls.  
**Prerequisites:** M2, M7, M10. **Output:** memory lifecycle and filtered retrieval interface.  
**Boundaries:** `apps/api/src/modules/memory`, `packages/context`; never automatically retain all conversation history.

| Task   | Input → responsibility → expected result                                                                                    | Depends / priority / size |
| ------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M13-01 | Memory categories → define kind/scope/sensitivity/expiry/provenance schema → invalid scope rejected                         | M1, M2; P2; S             |
| M13-02 | Explicit user/profile promotion action → create memory revision and audit event → no implicit promotion                     | M7; M13-01; P2; S         |
| M13-03 | Memory content revision → embed using versioned pipeline and hash → embedding rebuildable                                   | M10-09; M13-01; P2; S     |
| M13-04 | Run context request → retrieve only authorized scope, freshness and sensitivity matches → each result cites memory revision | M10-10, M13-03; P2; S     |
| M13-05 | Memory update/delete/expiry → supersede or purge derived data and prevent stale reads → audit outcome                       | M13-01–04; P2; S          |
| M13-06 | Context budget → rank/cap memory and source context deterministically → explain included/excluded references                | M4, M13-04; P2; S         |

**Tests:** scope isolation, expiry, deletion, re-embedding, stale revision, context budget determinism. **Manual:** promote one fact, retrieve in same project, confirm absent in another workspace, delete and verify. **Debug checkpoint:** promotion event → stored revision → embedding hash → filtered result. **Failure modes:** conversation auto-ingestion, sensitive memory leakage, stale vector after deletion. **Gate:** retention is visible and reversible with provenance and scope guarantees.

### M14 — Observability, evaluation, and regression baseline

**Objective:** Make failures diagnosable across API, queue, worker, model, tool, parser, and UI without leaking secrets.  
**Prerequisites:** M2–M13; at least one end-to-end coding run. **Output:** correlated traces, metrics, operational views, versioned eval fixtures.  
**Boundaries:** `packages/observability`, instrumentation in service boundaries, evaluation datasets separated from production prompts.

| Task   | Input → responsibility → expected result                                                                                             | Depends / priority / size |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| M14-01 | Correlation IDs → define task/run/step/worker/tool trace attributes → propagated through async boundaries                            | M1, M2; P0; XS            |
| M14-02 | OTel config → instrument API/DB/queue/worker spans and core latency/error metrics → local collector view                             | M14-01; P1; S             |
| M14-03 | Model gateway calls → emit provider, model, latency, token/cost where available, retry count → redacted metadata                     | M5, M14-01; P1; S         |
| M14-04 | Langfuse integration → export selected model runs/evaluation tags under retention config → no secrets/raw sensitive data by default  | M5, M14-01; P2; S         |
| M14-05 | Redaction policy → add sentinel-based tests for credentials, private paths, prompts marked sensitive → traces/logs scrubbed          | M7, M14-02–04; P0; S      |
| M14-06 | Failure taxonomy → map common error codes to UI-safe diagnostics and operator detail → stable troubleshooting path                   | M1-08, M3; P1; S          |
| M14-07 | Evaluation fixtures → version golden runtime, policy, citation, retrieval, coding, recovery cases → report deltas                    | M4, M7, M11, M12; P1; M   |
| M14-08 | Dashboard/checkpoint → expose queue age, stuck run, worker heartbeat, provider failures, budget and approval wait → actionable panel | M14-02–07; P2; M          |

**Tests:** trace propagation across fake worker, redaction sentinels, metric cardinality bounds, deterministic eval report, baseline comparison. **Manual:** cause a test failure and follow trace ID end-to-end; confirm sensitive fixture absent. **Debug checkpoint:** event IDs and trace IDs aligned across each handoff. **Failure modes:** high-cardinality labels, raw prompt logging, eval drift hidden by aggregate score. **Gate:** operators can identify the failed seam and compare behavior against a versioned baseline.

### M15 — Security and reliability hardening

**Objective:** Validate the trust boundaries before real data or unattended execution.  
**Prerequisites:** M7–M14. **Output:** threat model, adversarial tests, recovery/revocation/retention controls, security review record.  
**Boundaries:** focused changes in auth, policy, daemon, workers, parser, storage, logging; every change gets its own task/PR.

| Task   | Input → responsibility → expected result                                                                                                                         | Depends / priority / size |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| M15-01 | Architecture trust boundaries → update threat model with assets, attacker, mitigations and residual risk → reviewable table                                      | M0–M14; P0; S             |
| M15-02 | API auth mode → implement authentication, workspace authorization and rate limits → cross-scope requests denied                                                  | M3; P0; M                 |
| M15-03 | Browser auth model → configure CSRF/CORS/cookie protections as applicable → negative tests pass                                                                  | M15-02; P0; S             |
| M15-04 | Secret handling map → ensure provider/tool secrets remain in secret manager/keychain and are scoped → rotation/revocation verified                               | M5, M6, M8; P0; S         |
| M15-05 | Sandbox profile → verify non-root, read-only root, dropped caps, CPU/memory/disk/process/time limits → escape probes fail                                        | M8, M9; P0; M             |
| M15-06 | Network policy → default-deny worker egress; explicit research destinations → denied destination fixture                                                         | M7, M9, M12; P0; S        |
| M15-07 | Upload threat cases → test MIME spoof, zip traversal/bomb, parser timeout and malformed docs → bounded failure, original preserved                               | M10; P0; S                |
| M15-08 | Data lifecycle → implement configurable retention and deletion/reconciliation for DB, object, vectors, local cache → evidence report                             | M10, M13; P1; M           |
| M15-09 | Recovery scenario → restore DB/object manifest, apply deletion ledger, rebuild supported Redis dispatch state, surface deferred in-progress runs → timed runbook | M2-09, M10, M14; P1; M    |
| M15-10 | Security regression → add injection/approval bypass/stale lease/path escape test set → CI blocks regressions                                                     | M7–M15; P0; M             |

**Tests/manual:** cross-workspace access; prompt injection cannot grant capability; approval digest tamper; revoked daemon; stale fence; denied egress; container limits; object deletion reconciliation; restore drill. **Debug checkpoint:** identify boundary and principal for each denied action; confirm denial is recorded without leaking. **Failure modes:** trusting prompt instructions, credentials in model context, insecure local defaults, deletion only from SQL. **Gate:** security owner signs residual-risk review; high-impact and cross-scope negative cases pass; restore/revocation procedures are executable.

### M16 — Deployment, operations, and MVP release

**Objective:** Package a small personal deployment with safe defaults, repeatable upgrade, backup, and rollback.  
**Prerequisites:** M8–M15. **Output:** Compose or equivalent personal deployment, deployment config, runbooks, release checklist.  
**Boundaries:** `infra/deploy`, operational docs, release metadata; do not add Kubernetes as a default target.

| Task   | Input → responsibility → expected result                                                                                             | Depends / priority / size |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| M16-01 | Supported personal target → document topology and ports/secrets/data paths → no DB/Redis/object store public exposure                | M0, M15; P0; S            |
| M16-02 | Build manifests → create pinned images for API/UI/processor/worker → non-root, health checks, reproducible labels                    | M8–10, M15; P0; M         |
| M16-03 | Runtime config → validate required secrets, URLs, retention, placement defaults → safe startup errors                                | M16-01; P0; S             |
| M16-04 | Upgrade path → apply expand/contract migrations and readiness sequencing → upgrade from prior MVP version succeeds                   | M2, M16-02; P0; S         |
| M16-05 | Backup runbook → back up DB/object manifests and secret references; document encryption and retention → restore evidence linked      | M15-09; P0; S             |
| M16-06 | Rollback plan → define app image rollback and forward-fix migration strategy → destructive rollback avoided/documented               | M16-04; P1; S             |
| M16-07 | Release smoke path → automate create task → approve action → run local/cloud eligible test → inspect artifact/cancel/resume → report | M3, M8–15; P0; M          |
| M16-08 | Operator runbook → health, queue drain, worker revoke, restore, upgrade, data deletion → steps verified by another operator          | M14–16; P1; S             |

**Tests/manual:** clean install; migration upgrade; backup/restore; service restart; Redis rebuild; user-visible placement; revoke local daemon; release smoke. **Debug checkpoint:** deployment health/readiness → DB migration version → queue age → worker heartbeat → run trace. **Failure modes:** secret in image/env sample, public internal port, untested migration order, restore omits object data. **Gate:** independent operator completes install, smoke flow, backup/restore and upgrade from documentation.

### M17 — Later extensibility, only when evidence supports it

**Objective:** Add capabilities without prebuilding scale or complexity. These items are deliberately uncommitted until a trigger is measured.  
**Prerequisites:** MVP release plus recorded workload/evaluation evidence.

| Candidate task                              | Trigger and bounded result                                                                                                                    | Priority / size |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| M17-01 Temporal/durable workflow evaluation | Long waits, complex timers/fan-out, or BullMQ reconciliation pain measured; produce comparison ADR and migration spike only                   | P3; S           |
| M17-02 Dedicated vector/search evaluation   | pgvector filtered recall, p95 latency, or OLTP contention fails target at measured corpus; benchmark options, preserve Postgres metadata/auth | P3; S           |
| M17-03 Stronger sandbox evaluation          | Threat model or workload requires hostile-code boundary beyond Docker; evaluate microVM/managed isolation on representative task              | P2; M           |
| M17-04 Service extraction                   | A module needs independent scaling, deployment, or isolation proven by metrics; extract one module behind existing contract                   | P3; M           |
| M17-05 Multi-user/tenant product            | Product requires external users; define identity, tenant lifecycle, quotas, billing and support before enabling signup                        | P3; M           |
| M17-06 Advanced planner/delegation          | Evaluation shows bounded single-runtime profiles insufficient; prototype behind explicit budgets and approval boundaries                      | P3; M           |
| M17-07 Event partitioning/analytics         | Volume, retention or analytics burden is measured; benchmark before operational schema change                                                 | P3; S           |

**Gate:** each extension has a measured trigger, ADR with alternatives and operational cost, migration/recovery plan, and a reviewable prototype before production adoption.

## 6. Reusable coding-agent prompts

### Implementation task

```text
Implement roadmap task [ID: title] only.

Input/context: [contract, fixture, or existing behavior]
Responsibility: [one behavior]
Allowed files/packages: [paths]
Do not modify: [neighboring packages or unrelated files]
Expected result: [observable output]
Acceptance checks: [deterministic cases]
Required tests: [exact unit/integration/contract tests]

Before editing, inspect the owning package and its local instructions. Preserve public contracts unless this task explicitly changes them. Do not add dependencies, broaden scope, or refactor unrelated code. If a prerequisite or contract is missing, stop at the narrowest blocker and report it rather than inventing behavior. Implement the smallest change, run the required tests and relevant typecheck/lint, and report changed files, commands/results, edge cases, and remaining risks.
```

### Contract or migration task

```text
Implement [task ID] within [schema/module boundary]. Keep the change additive where possible. Include a clean-install migration test and an upgrade/rollback or forward-repair note. Verify constraints in PostgreSQL, not only in application validation. Do not write another module's tables. Show the generated SQL or migration diff and test evidence. Stop if the change would alter immutable run/profile semantics without an ADR.
```

### Review task

```text
Review [PR/task ID] against its stated input, allowed scope, acceptance checks, and required tests. Do not edit files. Report only actionable findings, each with severity, file/line, reproduction or reasoning, and the smallest correction. Check for scope creep, missing negative tests, cross-workspace access, idempotency/retry safety, secret exposure, and mismatch between claimed and recorded behavior. If no issues are found, state the checks you actually inspected and any unverified assumptions.
```

## 7. Definition of done and PR/review checklist

### Task definition of done

- The stated responsibility is complete with no unrelated changes.
- Acceptance behavior is covered by deterministic tests; sensitive/stateful work includes a negative/failure path.
- Public contracts, event/schema versions, migration impact, and config changes are documented where applicable.
- Tests, typecheck, lint, and build relevant to the changed package pass; any unrun check is named with reason.
- Logs, events, and errors are bounded and redact secrets; authorization and workspace scope are enforced at the owning seam.
- Retry, duplicate delivery, cancellation, lease loss, and resume behavior are considered for stateful work.
- PR states exact behavior, test evidence, manual verification, migration/config impact, and residual risk.

### Reviewer checklist

- Does the diff match one roadmap task and its file boundary?
- Is the owning module the only writer to its tables?
- Are schema and runtime contracts versioned and validated at boundaries?
- Are tests deterministic, scoped, and include the likely failure mode?
- Can retry/duplicate/restart create a second side effect or lose a result?
- Does workspace scope apply before retrieval, listing, and object access?
- Is placement visible and incapable of silently changing from local to cloud?
- Are approvals bound to exact action digest, policy snapshot, scope, and expiry?
- Are filesystem/network/container/secret capabilities least-privilege and tested negatively?
- Can the next reviewer reproduce the result from documented commands and fixtures?

## 8. Regression strategy and debugging checkpoints

1. **Contract layer:** schema fixtures and transition table on each contract change; reject incompatible event/protocol changes without an explicit version plan.
2. **Module layer:** pure unit tests first; repository integration tests use disposable PostgreSQL and verify constraints, scope, rollback, and idempotency.
3. **Boundary layer:** adapter contract suites for models, tools, workers, object storage, parser, and MCP; default tests use fakes and never require credentials/network.
4. **Runtime layer:** fixed model/tool fixtures for success, malformed output, timeout, budget exhaustion, approval, cancellation, crash after side effect, duplicate delivery, and resume.
5. **Agent layer:** golden local repository tasks and prepared document/source sets; compare structured outcomes, diff hashes, citation resolution, and policy decisions. Keep evaluation data versioned; inspect case-level regressions, not only average scores.
6. **Release layer:** end-to-end smoke on local and cloud-eligible paths, backup/restore, revoke, migration upgrade, and Redis-loss reconstruction.

When a run fails, walk the same chain in order: request validation → persisted task/run/policy snapshot → outbox row → queue/lease/fencing token → worker protocol version → runtime step/checkpoint → model normalized response → tool validation/policy/invocation → artifact manifest → event sequence/SSE cursor. Record one run ID and trace ID in the issue. Do not debug a live provider when the deterministic fake reproduces the failure.

## 9. Milestone tracking template

```markdown
## Milestone M__ — [name]

Status: Todo | In progress | Review | Blocked | Done
Owner:
Start / target:
Gate owner:

| Task ID | Status | Owner | PR / evidence | Test result | Blocker |
| ------- | ------ | ----- | ------------- | ----------- | ------- |
| M__-01  | Todo   |       |               |             |         |

Gate checks:

- [ ] Acceptance criteria satisfied
- [ ] Required unit/integration/contract tests pass
- [ ] Manual verification recorded
- [ ] Failure/debug checkpoints reviewed
- [ ] Security/data/migration impact reviewed
- [ ] Next milestone prerequisites identified

Decision / residual risk:
```

**Status meanings:** Todo = not started; In progress = implementation underway; Review = code is ready for independent review; Blocked = an external decision/dependency prevents safe progress and is named; Done = task evidence accepted. A milestone is not Done until its gate has evidence and a named reviewer.

## 10. Initial decisions to resolve before implementation

Record answers as short ADRs or configuration decisions, not broad implementation tickets: repository/package manager and CI host; supported local OS and Docker availability; first model provider and permitted data egress; authentication/session approach for personal deployment; object storage and encryption key management; document upload limits and license/retention defaults; embedding model and vector dimension; which shell commands are allowlisted for the coding MVP; local-only defaults and explicit cloud transfer UX; target restore objectives. Any unresolved choice that affects schemas or trust boundaries blocks only the dependent task, not unrelated contract work.
