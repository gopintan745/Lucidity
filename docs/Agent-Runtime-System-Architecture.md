# System Architecture Document

## Personal General-Purpose Agent Runtime

**Status:** Proposed | **Version:** 1.0 | **Date:** 2026-11-29  
**Purpose:** Implementation-ready architecture for a reusable personal agent runtime supporting coding and academic research with hybrid local/cloud execution.

## 1. Executive summary

Build a general-purpose agent runtime that separates agent behavior from infrastructure, orchestration from execution, and placement policy from agent logic. Coding and academic research are its first profiles.

The MVP is a **modular monolith control plane** using **NestJS/TypeScript**, a **TypeScript bounded agent runtime**, provider-neutral **model gateway**, versioned **tool registry** (including MCP), **PostgreSQL/pgvector**, and **Redis/BullMQ**. A **local daemon** brokers access to approved folders and Docker sandboxes; **cloud Docker workers** execute isolated jobs. A **Python/FastAPI document-processing service** handles extraction. A **Next.js UI** provides tasks, approvals, projects, events, and artifacts. **OpenTelemetry and Langfuse** provide observability.

Keep deployment simple and boundaries clear. PostgreSQL is authoritative; queues are delivery infrastructure. Avoid microservices beyond the specialized document processor until evidence justifies extraction.

## 2. Goals and non-goals

### Goals

- Reusable bounded runtime for coding, research, and future agent profiles.
- Local-only, cloud-only, and explicit hybrid placement.
- Provider-neutral model, tool, context, memory, and artifact interfaces.
- Resumable tasks, human approvals, provenance, streaming events, and observability.
- Least-privilege execution and policy-enforced budgets.

### Non-goals for MVP

- Public multi-tenant SaaS, billing, enterprise SSO.
- Open-ended autonomous swarms or arbitrary host code execution.
- Building models, vector infrastructure, or academic indexes from scratch.
- Guaranteed correctness of generated code or research claims.
- Workflow authoring, fine-tuning, or data warehouse.

**Success:** A user can create, observe, approve, cancel, resume, and inspect a run. A coding profile works in a scoped repository sandbox. A research profile stores sources and produces a cited synthesis. Local work never silently moves to cloud.

## 3. Assumptions and constraints

1. Single primary user in MVP; all data still has workspace scope.
2. Hybrid placement is user-visible and policy-selected per run/step.
3. Local daemon runs on a user-controlled machine, initiates outbound authenticated connections, and accesses only paired folders.
4. Cloud workers are ephemeral; durable state is in Postgres/object storage.
5. Docker is the initial boundary, not a guarantee for hostile multi-tenant code.
6. Postgres is system of record; Redis is not.
7. BullMQ is an initial queue, replaceable if durable workflow requirements grow.
8. Model providers, MCP servers, web content, files, and model output are untrusted boundaries.
9. Research artifacts retain source IDs, retrieval timestamps, and evidence locators where permitted.
10. Object storage holds large binaries; relational storage holds metadata and searchable segments.

## 4. Requirements

### Functional

| ID    | Requirement                                                                |
| ----- | -------------------------------------------------------------------------- |
| FR-01 | Create, inspect, cancel, retry, and resume tasks.                          |
| FR-02 | Select profile, model policy, tools, limits, and placement.                |
| FR-03 | Stream status and output through SSE/WebSocket.                            |
| FR-04 | Normalize model streaming, tool calls, usage, and errors.                  |
| FR-05 | Register/version/discover/authorize built-in and MCP tools.                |
| FR-06 | Enforce policy on placement, models, tools, files, network, and artifacts. |
| FR-07 | Persist run state, checkpoints, events, provenance, and artifacts.         |
| FR-08 | Run local daemon and cloud workers behind a common protocol.               |
| FR-09 | Extract common research documents through Python service.                  |
| FR-10 | Pause for and audit human approvals.                                       |
| FR-11 | Search scoped project/task memory.                                         |
| FR-12 | Capture correlated traces, logs, metrics, usage, and outcomes.             |

Quality attributes: security and least privilege; durable/resumable execution; auditable provenance; modular extensibility; interactive streaming; portability; maintainability through module boundaries.

## 5. Architectural decisions (ADRs)

**ADR-001 Modular monolith.** NestJS modules with interfaces/events; no cross-module table writes. Extract only for measured scale/isolation/deployment needs.

**ADR-002 Generic runtime.** Runtime owns the bounded loop; agent profiles own instructions, tool sets, model policy, and limits. Profiles are versioned and checksummed.

**ADR-003 Provider-neutral gateway.** Normalize requests, streams, tools, usage, retries, errors; retain provider-specific capability metadata.

**ADR-004 Registry around all tools.** Built-in and MCP tools share schemas, versions, risk, capabilities, idempotency and timeout metadata. MCP compatibility does not confer trust.

**ADR-005 Postgres/pgvector.** Transactional state, metadata, events and early semantic retrieval in one system.

**ADR-006 Redis/BullMQ initially.** Use transactional outbox; queue is at-least-once delivery, never authoritative state. Consider Temporal when durable timers/complex branching become painful.

**ADR-007 Common worker protocol.** Local daemon and cloud workers consume scoped job envelopes and emit idempotent events/results.

**ADR-008 Python document processor.** FastAPI handles extraction/OCR/conversion, not agent orchestration.

**ADR-009 OTel + Langfuse.** OTel for service traces/metrics; Langfuse for LLM runs/evaluations. Correlate by task/run/step and redact sensitive content.

**ADR-010 Human gates.** Policy can pause before high-impact actions; approval is time-bounded and bound to an action digest.

## 6. Logical and deployment architecture

### System context

```mermaid
flowchart LR
 U[User] --> UI[Next.js UI]
 UI --> API[NestJS API / modular control plane]
 CLI[CLI and API clients] --> API
 API --> PG[(PostgreSQL + pgvector)]
 API --> Q[(Redis / BullMQ)]
 API --> OBJ[(Object storage)]
 API --> MG[Model gateway]
 MG --> MP[Model providers]
 API --> TR[Tool registry and policy]
 TR --> MCP[MCP servers / external APIs]
 Q --> CW[Cloud Docker workers]
 Q <--> LD[Local daemon]
 LD --> LS[Approved folders / local sandbox]
 CW --> DP[Python FastAPI document service]
 API --> OT[OpenTelemetry]
 API --> LF[Langfuse]
```

### Deployment

```mermaid
flowchart TB
 subgraph Local[User machine]
  Browser --> Daemon[Local daemon]
  Daemon --> Sandbox[Docker sandbox]
  Sandbox --> Workspace[Allowlisted workspace]
 end
 subgraph Hosted[Cloud or home server]
  Edge[HTTPS ingress] --> Next[Next.js]
  Next --> API[NestJS modular monolith]
  API --> DB[(Postgres)]
  API --> Redis[(Redis)]
  API --> Store[(Object storage)]
  Redis --> Workers[Ephemeral worker pool]
  API --> Docs[FastAPI processor]
  API --> Telemetry[OTel collector / Langfuse]
 end
 Daemon -->|outbound TLS| API
 Workers --> Store
 Workers --> Docs
```

**Control plane:** identity/workspace, lifecycle, scheduling, policy, context, approvals, event persistence, user API. It does not execute arbitrary repository commands.

**Execution plane:** runtime workers perform model/tool loops. Local workers see only paired workspaces; cloud workers see staged artifacts only and explicitly allowed network resources.

| Module                  | Responsibility / interface                         |
| ----------------------- | -------------------------------------------------- |
| Identity & Workspace    | Authentication context, ownership, workspace scope |
| Task Manager            | Lifecycle, budgets, cancellation, retry            |
| Orchestrator            | Runtime loop, placement, checkpoints               |
| Agent Catalog           | Profile/version resolution                         |
| Policy & Approval       | Allow/deny/approval, capabilities, placement       |
| Context & Memory        | Retrieval and context assembly                     |
| Model Gateway           | Provider adapters and normalized streams           |
| Tool Registry           | Schemas, versions, invocation dispatch             |
| Worker Manager          | Pairing, heartbeat, lease, dispatch                |
| Artifact & Source Store | Immutable objects, provenance                      |
| Observability           | Correlation, redaction, traces and metrics         |
| API/UI                  | REST/SSE, validation, task and approval views      |

## 7. Interfaces and component behavior

Suggested API:

- `POST /v1/tasks`: create task with profile, placement, budget.
- `GET /v1/tasks/{id}`: status and summary.
- `POST /v1/tasks/{id}/cancel`; `POST /v1/runs/{id}/resume`.
- `GET /v1/runs/{runId}/events`: SSE with a persisted event UUID cursor and
  bounded PostgreSQL replay.
- `POST /v1/approvals/{id}/decision`.
- `GET /v1/artifacts/{id}`; `GET /v1/tools`.

Runtime boundary (illustrative TypeScript):

```ts
interface AgentRuntime {
  start(input: RunInput, deps: RuntimeDependencies): Promise<RunResult>;
  resume(
    checkpoint: RunCheckpoint,
    input: ResumeInput,
    deps: RuntimeDependencies,
  ): Promise<RunResult>;
  cancel(runId: string, reason?: string): Promise<void>;
}
interface RuntimeDependencies {
  models: ModelGateway;
  tools: ToolExecutor;
  context: ContextProvider;
  policy: PolicyEngine;
  events: EventPublisher;
  artifacts: ArtifactStore;
}
interface RunInput {
  taskId: string;
  runId: string;
  workspaceId: string;
  agentVersion: string;
  userMessage: string;
  placement: 'local' | 'cloud' | 'hybrid';
  limits: {
    maxSteps: number;
    maxWallTimeSeconds: number;
    maxToolCalls: number;
    maxTokens?: number;
  };
}
```

Bounded loop: resolve profile/policy → assemble scoped context → model request → validate tool request → authorize/pause → invoke tool → persist result/checkpoint → continue or finish. Enforce step, time, token, and tool budgets outside model instructions.

**Model gateway:** Normalize messages, response schema, tool definitions, sampling, timeout and trace metadata. Return typed content/tool calls, finish reason, usage and provider request ID. Adapters own provider auth, retries, and capability mapping. Fallback is allowed only when data egress policy permits it.

**Tool contract:** Stable ID/version, JSON schema, capabilities, risk, idempotency, timeout, network needs, redaction policy. Resolve exact version, validate input, evaluate policy, request approval if needed, execute, bound/redact output, persist and emit.

**Worker protocol:** Device registration, heartbeat, job lease with expiry/fencing token. Envelope contains run/attempt, policy snapshot, capability scope, artifact refs, deadlines and event cursor. Workers reject unsupported protocol versions. Local daemon uses outbound TLS/poll or stream; it is not a remote shell. Cloud jobs use short-lived artifact URLs and no host mount.

**Document service:** Typed asynchronous jobs; object references/checksums; MIME, size, page count, extraction version and errors; retain page/section coordinates for citations.

## 8. Data model

Core tables: `users`, `workspaces`, `projects`, `agent_definitions`, `tasks`, `runs`, `run_checkpoints`, `run_events`, `model_calls`, `tool_invocations`, `approvals`, `artifacts`, `sources`, `source_segments`, `memories`, `workers`, `outbox_events`, `credentials`.

Key fields:

- `runs`: task, sequence, status, placement, profile version, policy snapshot, start/end, error code.
- `run_events`: run, monotonic sequence, type, bounded JSON payload, timestamp.
- `tool_invocations`: tool/version, input/output references or hashes, status, approval.
- `artifacts`: workspace/run, object key, media type, size, checksum, classification.
- `sources/segments`: canonical DOI/URL, authors, retrieval time, license note, locator, extracted text reference, embedding/version.
- `memories`: workspace/project scope, kind, content, provenance, sensitivity, expiry.
- `outbox_events`: aggregate/type/payload, publish time, attempts.
- `credentials`: secret reference only, scopes and rotation metadata.

Invariants: workspace-filter every query; immutable resolved agent/policy versions per run; idempotent event IDs; monotonic per-run sequence; approvals bind exact action digest and expire; immutable artifact objects with checksums; memory retains scope/provenance; secrets never enter prompts, events or traces; queue messages carry references, not full context.

Use pgvector for source segments and explicitly promoted project memories. Apply scope filters before similarity ranking. Store raw binaries/extracted text in object storage as appropriate. Track embedding model/version and support rebuild. Do not automatically persist every conversation as memory.

## 9. Key workflows

### Task execution

```mermaid
sequenceDiagram
 actor User
 participant UI
 participant API
 participant Policy
 participant DB as PostgreSQL
 participant Q as Redis/BullMQ
 participant W as Worker
 participant RT as Runtime
 participant MG as Model gateway
 participant T as Tool registry
 User->>UI: Submit task and placement
 UI->>API: POST /v1/tasks
 API->>Policy: Evaluate request
 Policy-->>API: Constraints/decision
 API->>DB: Commit task, run, policy snapshot, outbox
 API-->>UI: taskId/runId
 DB->>Q: Outbox dispatcher enqueues
 Q->>W: Lease envelope
 W->>RT: Start run
 RT->>MG: Inference
 MG-->>RT: Text or tool call
 RT->>Policy: Authorize tool
 Policy-->>RT: Allow or approval required
 RT->>T: Invoke authorized tool
 T-->>RT: Bounded result
 RT->>DB: Checkpoint and events
 W-->>API: Progress/result
 API-->>UI: SSE events
```

This is the target architecture, not an end-to-end implemented workflow. Current code publishes `run.queued` to BullMQ, claims a durable PostgreSQL worker lease, and restores only never-claimed `QUEUED` jobs when missing. The worker handler is injected and does not yet define the persisted result lifecycle; expired in-progress recovery and generic event routing remain deferred. See the [implementation roadmap](./Implementation-Roadmap.md#m2-queue-and-reconciliation-definitions) and [persistence recovery contract](./Database-Vector-Persistence-Strategy.md#8-redis-and-bullmq).

Approval: persist exact action digest, reason, scope and expiry; emit approval-needed and pause. UI presents readable action. Decision records actor/time. Resume only if digest, policy snapshot and lease remain valid.

Research: search authorized sources → retain identifiers/retrieval time → fetch permitted docs → extract with segment locators → synthesize claims linked to evidence → deliver bibliography/provenance. Citation checks are quality gates, not truth guarantees.

Coding: inspect selected repo → edit in scoped sandbox → run only configured commands. Read-only mounts by default; write scope is selected checkout/worktree. Network and package installation are separate capabilities.

Event envelope: event ID, workspace/task/run IDs, sequence, timestamp, type, schema version, bounded data. Persist before streaming when practical; SSE resumes from last event ID. Projection is not source of truth.

## 10. Trust boundaries and security

Boundaries: client/API; control plane/provider; control plane/MCP; cloud/worker; daemon/host; worker/kernel/network; parser/upload; model versus user files, prompts and retrieved web content. Treat model outputs and retrieved content as untrusted; prompt instructions are never the security boundary.

Controls:

- TLS, encrypted databases/object store/backups, scoped authentication.
- Short-lived worker/daemon credentials, revocation, pairing and rotation.
- Secret manager/vault; credentials exposed only at invocation, never in context.
- Run-scoped expiring capabilities and audit grants.
- Non-root containers, read-only root, CPU/memory/process/disk/time limits; drop capabilities and use seccomp/AppArmor where available.
- Default-deny worker egress; explicit research destinations.
- Restricted mounts; never mount host home or credential folders into untrusted containers.
- Validate MIME, archive paths, size, decompression ratio and parser timeout.
- Redact traces/logs; cap output and retention.
- API validation, rate limits, CSRF protection where cookie auth applies.
- Audit policy changes, approvals, credential use, pairing/revocation.
- Encrypted backups and documented retention/deletion.

Placement is visible before run. Local-only means no silent cloud reroute. A model provider is also an egress destination; local execution does not imply local inference. Hybrid steps label transfers. Daemon enforces a folder allowlist.

## 11. Failure handling and consistency

| Failure                  | Response                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Model timeout/rate limit | Bounded jitter retry for retryable failures; respect deadline/provider policy                                    |
| Tool crash               | Record failure; retry only if idempotent; allow recovery or pause                                                |
| Worker loss              | Expired lease is fenced; in-progress recovery is deferred until checkpoint and eligibility contracts are durable |
| Duplicate delivery/event | Idempotency keys and unique event IDs                                                                            |
| API restart              | Rehydrate from Postgres; outbox republishes                                                                      |
| Redis loss               | Republish run intents and restore never-claimed queued jobs only; broader recovery is not yet implemented        |
| Postgres unavailable     | Stop new work; safely pause/fail workers                                                                         |
| Daemon offline           | Queue/pause/expire; reroute only after policy re-evaluation and user-visible consent                             |
| Parser error             | Preserve input; expose error and retry                                                                           |
| Approval expiry          | Deny; obtain fresh approval                                                                                      |

Use transactional outbox; commit state before dispatch. Run-queue delivery is at least once. Consumers are idempotent. Leases/fencing prevent stale workers committing after reassignment. Target run state machine: `queued → provisioning → running ↔ waiting_approval | paused → succeeded | failed | cancelled | expired`. The current consumer only makes the first `queued → provisioning` claim; result transitions and in-progress recovery remain follow-up work.

## 12. Scalability, observability and evaluation

Scale workers independently. Keep API calls short; stream separately. Index workspace/task/run chronology and event cursors. Object-store large content. Add event partitioning/retention only as volume requires. Apply provider concurrency limits, queue priorities, backpressure, output/context limits and budgets. Likely early bottlenecks: provider quotas, OCR, context size.

Evolution triggers: Temporal for complex durable workflow; separate services for independent scale/security; dedicated search/vector only after measured Postgres limits; multi-tenant controls before external users; microVM/managed sandbox before hostile workloads.

Propagate trace/task/run/step/worker/tool IDs. OTel spans across API, queue, worker, model, tool and processing. Metrics: queue wait, run duration, step count, tokens/cost, model latency, tool outcomes, retries, approval wait, heartbeat age, extraction throughput, cancellation latency. Langfuse captures model runs/evaluations with redaction and retention controls.

Dashboards: queue age, stuck runs, provider failures, worker availability, DB/Redis/object health, disk/memory, budget alerts. Evaluation covers schema compliance, policy, approval, injection resistance, citations, retrieval, coding completion, and interruption recovery; version datasets/profile/provider.

## 13. Technology rationale and deployment

| Technology          | Rationale                             | Revisit trigger                              |
| ------------------- | ------------------------------------- | -------------------------------------------- |
| NestJS/TypeScript   | Modules, validation, shared contracts | Existing stack/team dictates otherwise       |
| TypeScript runtime  | Reuse contracts and integrations      | Specialized workflows demand another runtime |
| Next.js             | Productive task/streaming/artifact UI | Native desktop need dominates                |
| Postgres/pgvector   | Transactions plus initial retrieval   | Measured scale/query limits                  |
| Redis/BullMQ        | Simple TypeScript queue               | Durable timer/branching needs                |
| Python/FastAPI      | Document/OCR ecosystem                | Processing needs change                      |
| Docker              | Portable execution packaging          | Hostile code needs stronger isolation        |
| MCP behind registry | Interoperable integration             | Wrap with stricter contracts as needed       |
| OTel + Langfuse     | Service and LLM observability         | Compliance/cost requires alternatives        |

**Development:** Docker Compose with Postgres/pgvector, Redis, object-store emulator, API, UI, processor, OTel, optional Langfuse, worker; daemon as local process.

**Personal deployment:** home server or small cloud. HTTPS-only ingress; private DB/Redis/object store; ephemeral cloud workers with restricted IAM; one paired daemon; encrypted backups and restore procedure.

**Hardening:** managed secrets, staging, signed/scanned images, migration strategy, health checks, quotas, retention, disaster recovery. Never expose Docker socket to API/general worker; use constrained supervisor.

## 14. Risks

| Risk                           | Mitigation                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------- |
| Platform scope delays value    | Ship coding and research profiles on shared runtime; defer advanced planners |
| Injection causes unsafe action | Capabilities, isolation, egress limits, approvals, adversarial evaluation    |
| Daemon becomes remote shell    | Narrow protocol, outbound pairing, folder allowlist, revocation              |
| Queue duplicates/stalls        | Postgres source, outbox, idempotency, lease reconciliation                   |
| Stale/private memory           | Explicit promotion, scope, provenance, expiry/deletion                       |
| Provider drift/lock-in         | Adapters, capability map, pinned configs, regression evaluation              |
| Unbounded cost                 | Per-run budgets, concurrency caps, alerts, hard stops                        |
| False citations                | Segment provenance, timestamps, citation validation, visible sources         |
| Container weakness             | Restrict exposure; upgrade to microVM/managed sandbox before hostile use     |
| Telemetry leaks data           | Redaction, minimized capture, retention and access control                   |

## 15. Implementation roadmap and acceptance

**Phase 0 — Foundations:** repo, Compose, contracts, auth/workspace, migrations, structured logs, OTel.  
Acceptance: services start; migrations repeat; health endpoints work; request trace crosses API/worker; repository methods enforce scope.

**Phase 1 — Runtime/model:** task lifecycle, one provider, bounded loop, persisted events, safe read-only tool, UI streaming.  
Acceptance: submit/stream/cancel/inspect; limits stop runaway loops.

**Phase 2 — Queue/cloud worker:** BullMQ, outbox, lease/heartbeat, Docker worker, retry/reconciliation, artifacts.  
Acceptance: API restart preserves jobs; duplicates do not duplicate effects; worker loss resumes or fails visibly.

**Phase 3 — Local daemon/coding:** secure pairing, folder allowlist, local transport, sandbox, repo tools, command budgets.  
Acceptance: only selected workspace accessible; offline visible; no silent cloud move; diffs/artifacts inspectable.

**Phase 4 — Registry/MCP/policy:** versions, MCP wrappers, capabilities, risk tiers, approval UI/audit.  
Acceptance: denied tools never run; approval binds exact parameters; expiry/denial safely stops or resumes.

**Phase 5 — Research/documents:** source registry, search/fetch, FastAPI extraction, segments, embeddings, cited synthesis.  
Acceptance: segment locators available; claims link to sources; failures visible/retryable; retrieval scope enforced.

**Phase 6 — Hardening/evaluation:** restore, retention/deletion, quotas, rate limits, injection suite, dashboards.  
Acceptance: restore demonstrated; budgets enforced; traces redact secrets; policy tests pass; stuck runs diagnosable.

Later: graph planning, workflow-engine migration, more providers, multi-user, specialized search, stronger isolation, advanced memory.

## 16. Open decisions

1. Home-hosted or cloud-first MVP.
2. Identity provider and local login.
3. Object storage and backup target.
4. Daemon stream versus long-poll transport.
5. Approval tiers for writes, network, packages, Git, external publishing.
6. Initial source providers and file formats.
7. Langfuse payload capture and retention.
8. Docker-only sandbox versus additional host-native adapters.

## 17. Glossary and maintenance

**Agent:** versioned behavior configuration. **Runtime:** bounded execution loop. **Control plane:** durable state, policy, scheduling and APIs. **Execution plane:** workers and processors. **Capability:** scoped permission. **Artifact:** immutable object with provenance. **Memory:** explicitly retained provenance-linked context. **Outbox:** transactional bridge to asynchronous delivery.

This proposed baseline reflects the referenced planning conversation and explicit assumptions above. Update ADRs when decisions change, and keep interfaces, diagrams, and acceptance criteria aligned with implementation.
