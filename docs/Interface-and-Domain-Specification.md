# Interface and Domain Specification

Lucidity Agentic Runtime | Version 0.1 | 1 December 2026

Purpose. This specification turns the agreed hybrid agent-runtime architecture into implementable domain and service contracts. It defines the stable TypeScript boundary between the NestJS control plane, generic runtime, model and tool adapters, local daemon, cloud workers, persistence, and document-processing service. Coding and academic research are initial agent profiles; neither is embedded in the core domain.

Implementation baseline. Modular NestJS/TypeScript control plane; PostgreSQL through Prisma; Redis/BullMQ for dispatch; local daemon and cloud workers; object storage for large immutable content; Python service for specialized document extraction. Keep logical modules in one deployable control plane initially.

## 1. Design rules

| Rule                                   | Contract consequence                                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Task is intent; Run is attempt         | Retries create a new Run linked to the same Task; history stays immutable.                                       |
| Agent definitions are versioned inputs | Every Run snapshots an immutable AgentDefinition version and policy version.                                     |
| Control plane owns authority           | Workers receive scoped leases and capabilities; they cannot grant themselves permissions.                        |
| Placement is explicit                  | Local-only content never silently moves to cloud; transfers are named, authorized, and audited.                  |
| Logical paths only                     | Tools address /project/workspace, /project/inputs, /project/outputs, /project/tmp; no host paths or object keys. |
| Append-only execution record           | Events, step attempts, policy decisions, and artifact manifests preserve provenance.                             |
| Bounded execution                      | Every run has deadlines, step/tool/token budgets, and cancellation propagation.                                  |

## 2. Domain model

Identifiers are opaque UUIDs (string at API boundaries). Timestamps are UTC RFC 3339. Tenant/user ownership is represented explicitly even for a personal deployment so authorization does not depend on deployment shape.

| Entity          | Key fields                                                                         | Relationships / notes                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| AgentDefinition | id, slug, version, status, instructions, modelProfile, toolBindings, limits        | Immutable published version; owned by tenant; referenced by Task and snapshotted by Run.                                   |
| Task            | id, ownerId, projectId?, agentRef, objective, placement, status, createdAt         | User objective. Has 1..N Runs; optional idempotency key unique per owner.                                                  |
| Run             | id, taskId, attempt, status, agentSnapshot, policyVersion, workerId?, leaseUntil?  | One execution attempt. Has Steps, Events, Approvals, Artifacts, ContextSnapshot.                                           |
| Step            | id, runId, sequence, kind, status, inputRef?, outputRef?, startedAt?, endedAt?     | Ordered unit: model, tool, approval, backend, or evaluation. Step attempts retain failure history.                         |
| ToolDefinition  | id, name, version, inputSchema, outputSchema, capabilities, placement              | Registered contract; runtime adapter implementation is separate.                                                           |
| ToolInvocation  | id, runId, stepId, toolRef, callKey, status, resultRef?                            | Deduplication and audit record for each execution request.                                                                 |
| Worker          | id, kind, capabilities, placement, status, lastHeartbeatAt, version                | Registered local daemon or cloud worker. Leases are short-lived and renewable.                                             |
| Approval        | id, runId, action, summary, risk, status, expiresAt, decidedBy?                    | Binds decision to exact action digest and policy version.                                                                  |
| Artifact        | id, runId, logicalPath, mediaType, size, checksum, storageRef, provenance          | Immutable content version; metadata in PostgreSQL, bytes in object/local artifact storage.                                 |
| MemoryRecord    | id, scope, kind, contentRef, provenance, sensitivity, expiresAt?                   | Working/episodic/semantic/project scope; retrieval is policy-filtered.                                                     |
| Policy          | id, version, rules, status                                                         | Versioned decision rules for tool, placement, egress, resource, and promotion decisions.                                   |
| DomainEvent     | id, aggregateType, aggregateId, sequence, type, schemaVersion, occurredAt, payload | Durable domain event; `run.queued` has a run-dispatch outbox intent. Payload excludes secrets and unnecessary raw content. |

### 2.1 Value objects and enums

```typescript
type UUID = string;
type ISODateTime = string;
type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };
type AgentRef = { id: UUID; version: string };
type ModelProfile = {
  provider: string;
  model: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseFormat?: 'text' | 'json';
};
type RunLimits = {
  maxSteps: number;
  maxToolCalls: number;
  maxTokens?: number;
  timeoutMs: number;
  maxRetries: number;
};
type Placement = 'local_only' | 'cloud_only' | 'either' | 'hybrid';
type StorageMode = 'local' | 'cloud' | 'hybrid';
type TaskStatus = 'queued' | 'active' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled';
type RunStatus =
  | 'queued'
  | 'provisioning'
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';
type StepStatus =
  'pending' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
type WorkerKind = 'local_daemon' | 'cloud_worker';
type EventType =
  | 'task.created'
  | 'run.queued'
  | 'run.started'
  | 'run.paused'
  | 'run.resumed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled'
  | 'step.started'
  | 'step.completed'
  | 'step.failed'
  | 'tool.requested'
  | 'tool.completed'
  | 'approval.requested'
  | 'approval.decided'
  | 'artifact.created'
  | 'worker.registered'
  | 'worker.heartbeat';
```

### 2.2 Relationships

Task 1—N Run; Run 1—N Step; Step 0—N ToolInvocation; Run 1—N DomainEvent, Approval and Artifact. A Run references a frozen agent definition, policy version, context snapshot, and (while executing) one worker lease. Memory records may be linked to a project, task, or run, but their scope and provenance remain explicit.

MVP persistence: Prisma relational rows for entities and event outbox; JSONB only for versioned configuration snapshots and schema-validated payloads. Store large prompts, tool outputs, documents, and artifacts by immutable content reference with checksum and access policy. Do not put binary content or secrets in event payloads.

## 3. TypeScript contracts

```typescript
export interface AgentDefinition {
  id: UUID;
  slug: string;
  version: string;
  name: string;
  description?: string;
  instructions: string;
  model: ModelProfile;
  toolBindings: ToolBinding[];
  context: ContextPlan;
  capabilities: string[];
  limits: RunLimits;
  placement: Placement;
  completionCriteria?: string[];
  status: 'draft' | 'published' | 'retired';
}
export interface ToolBinding {
  toolId: string;
  versionRange: string;
  enabled: boolean;
  config?: JsonValue;
}
export interface ContextPlan {
  sources: string[];
  maxTokens?: number;
  includeConversation: boolean;
}
export interface CreateTaskInput {
  projectId?: UUID;
  agent: AgentRef;
  objective: string;
  placement?: Placement;
  inputArtifactIds?: UUID[];
  idempotencyKey: string;
  metadata?: Record<string, string>;
}
export interface Task {
  id: UUID;
  ownerId: UUID;
  projectId?: UUID;
  objective: string;
  agent: AgentRef;
  placement: Placement;
  status: TaskStatus;
  createdAt: ISODateTime;
  latestRunId?: UUID;
}
export interface Run {
  id: UUID;
  taskId: UUID;
  attempt: number;
  status: RunStatus;
  agent: AgentDefinition;
  policyVersion: string;
  workerId?: UUID;
  leaseUntil?: ISODateTime;
  createdAt: ISODateTime;
  startedAt?: ISODateTime;
  endedAt?: ISODateTime;
}
export interface Step {
  id: UUID;
  runId: UUID;
  sequence: number;
  kind: 'model' | 'tool' | 'approval' | 'backend' | 'evaluation';
  status: StepStatus;
  startedAt?: ISODateTime;
  endedAt?: ISODateTime;
  inputRef?: string;
  outputRef?: string;
  error?: RuntimeError;
}
export interface AgentRuntime {
  createTask(input: CreateTaskInput, actor: ActorContext): Promise<Task>;
  startRun(taskId: UUID, actor: ActorContext): Promise<Run>;
  pause(runId: UUID, actor: ActorContext): Promise<Run>;
  resume(runId: UUID, actor: ActorContext): Promise<Run>;
  cancel(runId: UUID, actor: ActorContext): Promise<Run>;
  getRun(runId: UUID, actor: ActorContext): Promise<Run>;
}
export interface ActorContext {
  subjectId: UUID;
  tenantId: UUID;
  roles: string[];
  requestId: string;
}

export interface AgentTool<I = unknown, O = unknown> {
  definition: ToolDefinition;
  execute(input: I, context: ToolExecutionContext): Promise<ToolExecutionResult<O>>;
}
export interface ToolExecutionContext {
  tenantId: UUID;
  taskId: UUID;
  runId: UUID;
  stepId: UUID;
  invocationId: UUID;
  workerId: UUID;
  signal: AbortSignal;
  deadline: ISODateTime;
  capabilities: ReadonlySet<string>;
  policyDecisionId: UUID;
  workspace: WorkspaceGrant;
  traceId: string;
}
export interface ToolExecutionResult<O> {
  output: O;
  artifacts?: ArtifactDescriptor[];
  usage?: { bytesRead?: number; bytesWritten?: number };
}
export interface ToolDefinition {
  id: string;
  version: string;
  description: string;
  inputSchema: JsonValue;
  outputSchema: JsonValue;
  requiredCapabilities: string[];
  placement: Placement;
  timeoutMs: number;
  idempotent: boolean;
}
export interface WorkspaceGrant {
  projectId: UUID;
  mounts: Array<{ logicalPath: string; mode: 'read' | 'write'; allowedPrefixes: string[] }>;
  snapshotId: string;
}

export interface ModelGateway {
  generate(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}
export interface ModelRequest {
  model: ModelProfile;
  messages: ModelMessage[];
  tools?: ModelToolSpec[];
  responseFormat?: 'text' | 'json';
  metadata: { taskId: UUID; runId: UUID; stepId: UUID; traceId: string };
}
export type ModelEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call'; callId: string; name: string; arguments: JsonValue }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'completed'; finishReason: string };
export interface ContextProvider {
  build(request: ContextRequest, signal: AbortSignal): Promise<ContextSnapshot>;
}
export interface ContextRequest {
  taskId: UUID;
  runId: UUID;
  projectId?: UUID;
  plan: ContextPlan;
  budgetTokens?: number;
  policyVersion: string;
}
export interface ContextSnapshot {
  id: UUID;
  entries: ContextEntry[];
  tokenEstimate: number;
  checksum: string;
}
export interface ContextEntry {
  kind: string;
  sourceRef: string;
  contentRef: string;
  trust: 'instruction' | 'user' | 'external' | 'tool';
  sensitivity: string;
}
export interface ExecutionBackend {
  submit(request: ExecutionRequest): Promise<ExecutionLease>;
  cancel(leaseId: string, reason: string): Promise<void>;
}
export interface ExecutionRequest {
  runId: UUID;
  taskId: UUID;
  placement: Placement;
  requiredCapabilities: string[];
  limits: RunLimits;
  workspace: WorkspaceGrant;
  policyVersion: string;
}
export interface ExecutionLease {
  leaseId: string;
  workerId: UUID;
  expiresAt: ISODateTime;
  protocolVersion: string;
}
export interface ApprovalService {
  request(input: ApprovalRequest): Promise<Approval>;
  decide(
    id: UUID,
    decision: 'approved' | 'rejected',
    actor: ActorContext,
    ifMatch: string,
  ): Promise<Approval>;
}
export interface ApprovalRequest {
  runId: UUID;
  action: string;
  summary: string;
  risk: 'low' | 'medium' | 'high';
  actionDigest: string;
  policyVersion: string;
  expiresAt: ISODateTime;
}
export interface EventEnvelope<T = JsonValue> {
  id: UUID;
  type: string;
  schemaVersion: number;
  aggregate: { type: string; id: UUID; sequence: number };
  occurredAt: ISODateTime;
  tenantId: UUID;
  traceId: string;
  data: T;
}
export interface ArtifactDescriptor {
  id: UUID;
  logicalPath: string;
  mediaType: string;
  size: number;
  checksum: string;
  provenance: { runId: UUID; stepId?: UUID };
}
export interface MemoryStore {
  put(input: MemoryWrite): Promise<MemoryRecord>;
  search(query: MemoryQuery): Promise<MemoryHit[]>;
}
export interface MemoryWrite {
  scope: { kind: 'project' | 'user' | 'task'; id: UUID };
  kind: 'episodic' | 'semantic' | 'project';
  content: string;
  provenance: string;
  sensitivity: string;
  expiresAt?: ISODateTime;
}
export interface MemoryQuery {
  scope: { kind: 'project' | 'user'; id: UUID };
  query: string;
  limit: number;
  allowedSensitivity: string[];
}
export interface PolicyEngine {
  evaluate(input: PolicyInput): Promise<PolicyDecision>;
}
export interface PolicyDecision {
  id: UUID;
  outcome: 'allow' | 'deny' | 'approval_required';
  reasonCode: string;
  policyVersion: string;
  obligations?: string[];
  actionDigest: string;
}
export interface WorkerRegistration {
  workerId: UUID;
  kind: WorkerKind;
  protocolVersion: string;
  capabilities: string[];
  placement: Placement;
  attestation?: string;
}
export interface WorkerHeartbeat {
  workerId: UUID;
  sequence: number;
  sentAt: ISODateTime;
  activeLeaseIds: string[];
  health: 'healthy' | 'degraded';
  capacity: { slots: number; used: number };
}
export interface RuntimeError {
  code: string;
  category:
    | 'validation'
    | 'authorization'
    | 'policy'
    | 'worker'
    | 'provider'
    | 'tool'
    | 'storage'
    | 'budget'
    | 'internal';
  message: string;
  retryable: boolean;
  correlationId: string;
  details?: JsonValue;
}
```

## 4. Lifecycle state machines and invariants

| Object       | Allowed transitions                                                                                                        | Invariant                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Task         | queued → active → succeeded \| failed \| cancelled; active ↔ waiting_approval                                              | Task status summarizes latest run; prior runs remain queryable.                                                       |
| Run          | queued → provisioning → running ↔ waiting_approval; running ↔ paused; active → succeeded \| failed \| cancelled \| expired | Terminal states immutable. Resume reuses same run only from paused or resolved approval; retry creates a new run.     |
| Step         | pending → running → succeeded \| failed \| skipped \| cancelled; running → waiting_approval                                | Sequence unique per run. A step has one terminal outcome; retries create attempt records or new step attempt numbers. |
| Approval     | pending → approved \| rejected \| expired \| cancelled                                                                     | Decision binds actionDigest, actor, policy version, and expiry; changed action requires new approval.                 |
| Worker lease | issued → renewed* → completed \| revoked \| expired                                                                        | Worker must hold current lease and fencing token to report mutations; heartbeat cannot extend past run deadline.      |

Invariants: one active lease per run; monotonic aggregate sequence; tenant ownership checked on every read/write; cancellation is idempotent and propagates to active tool/backend; policy is re-evaluated at action time; stale approval or worker fencing token is rejected; artifact publication occurs only after checksum verification; promotion to canonical project requires explicit user action and base-version match. The current worker adapter claims only `QUEUED` runs and transitions them to `PROVISIONING`; expired in-progress lease recovery is deferred until eligibility and checkpoint-resume contracts are durable.

## 5. HTTP API contracts

Base path /v1. The table includes implemented and planned operations; the published [OpenAPI schema](../apps/api/openapi/openapi.json) is authoritative for implemented task/run/event routes. Their errors use problem details with stable codes, and their responses do not currently add `requestId` or ETag fields. The implemented task-creation request requires an `idempotencyKey` property in its JSON body. Authentication and tenant/workspace scope are resolved server-side; clients must not supply identity headers.

| Method and path                | Request                                         | Success response                                                                                                            |
| ------------------------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| POST /tasks                    | CreateTaskRequest (`idempotencyKey` in body)    | 201 { taskId, runId } — task, queued run, initial event, and dispatch intent are created atomically.                        |
| GET /tasks/{taskId}            | —                                               | 200 task detail object with `runs[]`, scoped to the authenticated workspace.                                                |
| POST /tasks/{taskId}/runs      | { reason? }                                     | 202 { run } — creates new attempt.                                                                                          |
| GET /runs/{runId}              | —                                               | 200 public run detail object; internal policy snapshots and object keys are omitted.                                        |
| POST /runs/{runId}/pause       | { reason? }                                     | 200 { run } — only if backend supports safe pause.                                                                          |
| POST /runs/{runId}/resume      | { }                                             | 202 { run }                                                                                                                 |
| POST /runs/{runId}/cancel      | { reason? }                                     | 202 { run } — repeated cancellation is idempotent.                                                                          |
| GET /runs/{runId}/events       | SSE query: `after` UUID or `Last-Event-ID` UUID | text/event-stream of persisted EventEnvelope records; Last-Event-ID takes precedence and replay is paged in sequence order. |
| POST /approvals/{id}/decision  | { decision, comment? } + If-Match               | 200 { approval }                                                                                                            |
| GET /artifacts/{id}            | —                                               | 307 scoped short-lived URL or streamed content; metadata via ?metadata=true.                                                |
| POST /projects/{id}/promotions | { runId, artifactIds, expectedBaseVersion }     | 202 { promotion } — explicit promotion operation.                                                                           |

```typescript
// Create task example
POST /v1/tasks
{
  "workspaceId":"uuid", "projectId":"uuid",
  "agent":{"id":"uuid","version":"1.2.0"},
  "objective":"Summarize the supplied papers and compare methods",
  "placement":"local", "idempotencyKey":"opaque-request-key"
}
// 201: { "taskId":"...", "runId":"..." }

// Error example: unsupported task placement
{ "type":"https://lucidity.dev/problems/validation-placement-invalid",
  "title":"Invalid placement", "status":400,
  "code":"VALIDATION_PLACEMENT_INVALID",
  "detail":"placement must be one of: local, cloud, hybrid.", "field":"placement" }
```

## 6. Event schemas and delivery

Persist committed events in PostgreSQL with their domain transaction. Any asynchronous delivery is at least once and its consumers deduplicate on event ID and enforce aggregate sequence. The currently implemented outbox delivery is the `run.queued` BullMQ job only; generic event dispatch has a separate planned contract. SSE reconnect uses Last-Event-ID; authorization is rechecked for each subscription. Schema versions are additive within a major contract; breaking changes use a new event type or explicit version and consumer migration window.

```typescript
{
  "id":"uuid", "type":"approval.requested", "schemaVersion":1,
  "aggregate":{"type":"run","id":"uuid","sequence":14},
  "occurredAt":"2026-12-01T12:00:00Z", "tenantId":"uuid", "traceId":"...",
  "data":{"approvalId":"uuid","action":"workspace.delete","summary":"Remove generated temp file",
    "risk":"medium","actionDigest":"sha256:...","expiresAt":"2026-12-01T12:15:00Z"}
}
```

Never place credentials, raw secrets, full private document text, or unrestricted storage URLs in events. Use stable references and authorized fetch APIs. PostgreSQL is the durable event source, and SSE reads from its event cursor. The current BullMQ transport carries run-dispatch jobs only; it is not a generic event-to-SSE notifier. `published_at` records that run-queue delivery only. Generic event routing needs separately owned per-destination state and is tracked as M2-10/M2-11 in [Implementation-Roadmap.md](./Implementation-Roadmap.md).

## 7. Local-cloud worker protocol

Protocol version 1 uses an outbound authenticated daemon connection (WebSocket or gRPC stream) so the local daemon need not expose an inbound port. Cloud workers use the same message contract over an internal authenticated channel. Transport encryption, worker identity, tenant binding, short-lived lease token, and fencing token are mandatory.

| Message             | Direction                  | Required fields / behavior                                                                                 |
| ------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Register            | worker → control           | WorkerRegistration; server returns workerId, accepted protocol, heartbeat interval.                        |
| Heartbeat           | worker → control           | Monotonic sequence, health/capacity, active leases; server returns lease renewals/revocations.             |
| AssignRun           | control → worker           | run/task IDs, lease ID, expiry, fencing token, snapshot refs, scoped capabilities, limits, policy version. |
| RunEvent            | worker → control           | sequence, run/step IDs, event type, safe payload; duplicate sequence ignored, gaps trigger resync.         |
| ToolRequest         | worker → control/tool host | invocation ID, tool/version, JSON input, action digest, context; policy check precedes execution.          |
| ApprovalRequired    | worker → control           | action summary, digest, risk, expiry; worker blocks that action pending decision.                          |
| ArtifactManifest    | worker → control           | logical path, checksum, size, media type, transfer ref; published after verified upload.                   |
| Cancel/LeaseRevoked | control → worker           | reason and fencing token; worker stops subprocesses, revokes secrets and acknowledges cleanup.             |

Each transfer is explicitly authorized and audited (run, source/destination, logical paths/object IDs, byte count, policy decision). Hybrid runs exchange immutable artifacts or patches; they do not share a mutable filesystem. A local-only task pauses if the daemon disconnects and is never automatically rescheduled to cloud. Local roots are user-approved and exposed only through a sandbox mount or filesystem broker.

## 8. Errors, idempotency, retries and versioning

| Code family      | Examples                                                    | Default handling                                                              |
| ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| VALIDATION_*     | schema invalid, unsupported version, path escape            | 4xx; do not retry.                                                            |
| AUTH__/ POLICY__ | forbidden, approval required, egress denied                 | 4xx or waiting approval; never retry blindly.                                 |
| WORKER_*         | unavailable, lease expired, protocol mismatch               | Retry provisioning within bound; fence stale worker.                          |
| MODEL_*          | rate limit, timeout, provider unavailable, malformed output | Retry only transient errors with jitter and budget check.                     |
| TOOL_*           | timeout, execution failed, invalid result                   | Tool-specific idempotency and bounded retry; preserve attempt output.         |
| STORAGE_*        | object unavailable, checksum mismatch, version conflict     | Fail closed for writes; retry temporary failures; quarantine partial objects. |
| BUDGET_*         | deadline, tokens, steps, quota exceeded                     | Stop safely; emit terminal reason and retain durable outputs.                 |
| INTERNAL_*       | unexpected runtime error                                    | Redacted diagnostic, correlation ID; no secret-bearing exception text.        |

Task create idempotency scope: (tenantId, actorId, endpoint, key); same key and same canonical request returns original response, different body returns 409. Tool invocation callKey is (runId, stepId, modelCallId, toolName); an idempotent tool may safely replay, otherwise runtime records uncertain outcome and requires reconciliation or explicit retry. Worker event writes are deduplicated by workerId + leaseId + sequence. Approval decisions use If-Match and unique decision idempotency key.

Agent definitions, policies, tools, and protocol contracts use immutable semantic versions. Runs pin exact versions and schema versions. API additions are backward compatible within /v1; removals/meaning changes require /v2 or deprecation period. Prisma migrations are forward-only in production with expand/contract rollout.

## 9. Validation, authorization and security

| Boundary            | Required checks                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agent publish       | Validate JSON Schema, tool existence/version, capability subset, model profile, limits, instruction size; published versions immutable.                            |
| Task create         | Authenticate actor; authorize project and agent; validate objective/metadata size; resolve placement and policy; bind input artifacts to tenant/project.           |
| Tool dispatch       | Validate input/output schemas; check required capability, path scopes, deadline, worker placement, network/egress and current policy; approval before side effect. |
| Worker registration | Authenticate device/service identity; bind worker to owner/tenant; verify protocol/capabilities; no client-asserted identity trust.                                |
| Artifact access     | Tenant/project/run ACL; short-lived scoped URLs; checksum and size validation; safe media handling.                                                                |
| Memory retrieval    | Scope filter before similarity search; enforce sensitivity/retention/tenant constraints; preserve provenance and trust labels.                                     |
| Document processing | Treat files and archives as hostile; enforce parser limits, archive traversal checks, MIME checks, decompression and time limits.                                  |

Default workspace policy: read selected workspace and staged inputs; write run working copy and /project/outputs; deny canonical deletion and access outside granted logical prefixes. Promotion is a separate explicit operation with optimistic version check. Do not expose host home, credentials, SSH agent, or Docker socket. Secrets are injected just in time to authorized adapters and excluded from logs, model context, and events unless a specific provider disclosure was approved.

## 10. MVP contracts and extension points

| MVP contract                                                 | Extension point                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| One agent definition schema; immutable versions              | Workflow graphs, delegation, evaluator plugins, agent composition.           |
| One generic model request/streaming event shape              | Provider-specific advanced features behind namespaced capability extensions. |
| Native TypeScript tools with JSON Schema validation          | MCP adapter and remote tool servers; signed third-party tool packages.       |
| Local daemon + cloud worker share lease protocol             | Additional schedulers, Kubernetes, microVMs, other execution environments.   |
| Context snapshot with explicit source references             | Pluggable rerankers, vector indexes, multimodal context sources.             |
| Postgres event/outbox, Redis/BullMQ dispatch, object storage | Dedicated event broker, workflow engine, distributed tracing backend.        |
| Memory record scopes and retrieval interface                 | Memory consolidation, graph memory, tenant-configurable retention.           |
| Policy decisions allow/deny/approval_required                | OPA/Rego, organization policy packs, formal policy simulation.               |

## 11. Reference execution flow

```mermaid
sequenceDiagram
  actor U as User
  participant API as NestJS API
  participant DB as PostgreSQL + Outbox
  participant Q as Redis/BullMQ
  participant W as Local daemon or cloud worker
  participant M as Model gateway
  participant P as Policy engine / tool host
  U->>API: POST /tasks (idempotency key)
  API->>DB: authorize, persist Task + Run + event
  DB->>Q: outbox dispatcher enqueues run
  Q->>W: assign run with lease and scoped grant
  W->>M: generate(model request)
  M-->>W: tool call event
  W->>P: validate + evaluate action
  P-->>W: allow / approval_required / deny
  W->>API: events, result, artifact manifest
  API->>DB: append ordered events and state
  API-->>U: SSE updates; final Run + artifacts
```

The Python document-processing service is a specialized capability behind a versioned adapter contract. It receives an authorized artifact reference and bounded processing request, then returns structured extraction metadata and derived artifacts. It does not own task/run lifecycle or bypass the runtime policy and artifact checks.

## 12. Initial implementation order

| Stage                   | Build                                                                                         | Exit condition                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1. Domain foundation    | Prisma schema, enums/value objects, agent versioning, task/run/step/event records, outbox.    | Task creation is authorized, idempotent, and auditable.                                |
| 2. Runtime loop         | Context snapshot, model gateway, tool registry, schema validation, bounded run lifecycle.     | A generic agent can complete a tool-using task with durable step history.              |
| 3. Worker protocol      | Registration, heartbeat, lease/fencing, cancellation, local daemon and cloud worker adapters. | Same run contract executes in either approved placement.                               |
| 4. Policy and approvals | Capability evaluation, action digest, approval API/event, workspace scopes.                   | Side effects are gated and approvals cannot be replayed for changed actions.           |
| 5. Artifacts and memory | Immutable manifests, safe transfers, project/user/task scopes, retrieval ACLs.                | Outputs and memory are attributable, scoped, and retrievable.                          |
| 6. Hardening            | Quotas, retention, redaction, observability, protocol compatibility, failure recovery.        | Lease loss, cancellation, retry, and partial upload produce safe recoverable outcomes. |

## Appendix A. Minimum acceptance checks

- Duplicate task requests with the same idempotency key create one Task and one initial Run.

- Concurrent runs use isolated working copies and cannot observe each other’s unpromoted writes.

- Approval is invalidated when the action digest or policy version changes.

- A stale worker lease cannot append events or publish artifacts after reassignment.

- Local-only runs pause on daemon loss and do not transfer project content to cloud.

- All event streams can resume after Last-Event-ID without duplicate user-visible state transitions.

- Tool, context, memory, and artifact access enforce tenant/project/run authorization.

- Terminal Run states and published AgentDefinition versions cannot be mutated.

- Retries respect deadline, budget, idempotency, and per-tool retry policy.

- Logs and event payloads contain no credentials or unnecessary source content.
