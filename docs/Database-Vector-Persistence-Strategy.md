# Database Design, Vector Storage and Persistence Strategy

**Lucidity Agentic Runtime**  
**Status:** Proposed implementation baseline  
**Version:** 1.0  
**Date:** 1 December 2026

## 1. Decision summary

Use PostgreSQL as the authoritative store for identity and workspace scope, projects, agent and tool versions, tasks, runs, steps, approvals, event history, artifacts and document metadata, memories, worker leases, usage, model calls, and audit records. Use Prisma for ordinary transactional domain access and explicit SQL migrations for PostgreSQL features Prisma cannot express safely (pgvector, partial indexes, row-level security, generated/search columns, and selected composite constraints). Store binary files and large immutable text payloads in object storage; store their checksums, ownership, provenance, residency class, and lifecycle metadata in PostgreSQL. Use Redis/BullMQ only for dispatch, short-lived coordination, caching, and rate limiting. Every queued job must be reconstructible from PostgreSQL and object references.

Keep the first deployment as the existing NestJS modular monolith with PostgreSQL/pgvector, Redis/BullMQ, an object store, local daemon, cloud workers, and Python document processor. Do not add a separate vector database, event platform, or database per module at MVP scale. Make data scope and placement explicit now so the personal deployment can later support multiple users and isolated workspaces without changing ownership semantics.

## 2. Scope, assumptions, and terms

This design extends the agreed generic agent runtime and domain contract. Coding and academic research are profiles over the same task/run/step model. A task captures user intent; each run is an immutable execution attempt. A step is an ordered unit of work within one run. An artifact is a logical output whose bytes live outside the relational database. A document is an ingested source with one or more extraction revisions and chunks. A memory is explicitly promoted retained knowledge, not an automatic copy of every conversation.

Assumptions:

- MVP has one primary user but uses `tenant_id` and `workspace_id` scoping from day one.
- A tenant is the authorization and quota boundary. A workspace is the data and residency boundary; projects group workspaces/resources according to product policy. For MVP, each project belongs to exactly one workspace.
- IDs are UUIDs. Timestamps are UTC `timestamptz`. Public APIs never expose object keys or secret-manager paths directly.
- Agent definitions, policies, tool contracts, model profiles, and worker protocol versions are pinned by immutable version for every run.
- A local-only run pauses on daemon loss; it cannot be silently reassigned to cloud. Local-cloud transfer is explicit, policy-checked, and audited.
- PostgreSQL is the source of truth. Redis is rebuildable. Object storage is durable content storage and is reconciled against PostgreSQL manifests.
- Postgres version is PostgreSQL 16 or later for the baseline. Pin and validate the exact managed-service version before deployment. Enable the `vector` extension through an operational migration before creating vector columns.

## 3. Data ownership and persistence boundaries

| Data                                | Owner / scope                                | System of record                                                                            | Notes                                                                                                |
| ----------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| User, tenant, workspace, project    | Tenant; workspace is residency boundary      | PostgreSQL                                                                                  | Every application query carries tenant and workspace authorization context.                          |
| Agent/tool/policy versions          | Tenant or system catalog                     | PostgreSQL                                                                                  | Published versions are immutable; new behavior creates a new version.                                |
| Task/run/step/approval/event        | Tenant + workspace, project where applicable | PostgreSQL                                                                                  | Strong consistency for state transitions; append-only event history.                                 |
| Worker registration and lease       | Tenant; worker identity                      | PostgreSQL                                                                                  | Heartbeat may be coalesced, but lease ownership and fencing token are durable.                       |
| Model/tool payloads and checkpoints | Run/workspace                                | Object store for large payloads; PostgreSQL reference and hash                              | Small bounded JSON may remain in JSONB. Never put secrets in payloads.                               |
| Artifact/document bytes             | Workspace residency class                    | Object store or local workspace CAS                                                         | PostgreSQL manifest is authoritative for discoverability and access control.                         |
| Document extracted text/chunks      | Document/workspace                           | PostgreSQL for bounded chunks and search metadata; object store for large extraction output | Chunks may be regenerated from an immutable extraction revision.                                     |
| Embeddings                          | Chunk or memory revision                     | pgvector initially                                                                          | Embeddings are derived data; record model, dimension, and content hash. Rebuild is possible.         |
| Queue messages, cache, rate limits  | None; derived from durable records           | Redis                                                                                       | Rebuildable and disposable. Never sole record of task state, approval, event, checkpoint, or result. |
| Credentials                         | Tenant/workspace integration                 | External secret manager or OS keychain                                                      | PostgreSQL stores opaque secret reference, scopes, and rotation metadata only.                       |
| Traces and metrics                  | Operational environment                      | OTel backend/Langfuse                                                                       | Redact content by default; correlate with opaque IDs. Not the audit log.                             |

Each NestJS module owns its tables and repository methods. Other modules call the owning module's service or consume an event; they do not write another module's tables. Workers receive scoped identifiers, version snapshots, short-lived credentials, leases, and object URLs with narrow permissions, never database credentials.

### 3.1 Scope keys and authorization

All workspace-owned rows carry `tenant_id` and `workspace_id` directly or derive both through a parent relation. For high-risk tables, duplicate scope columns deliberately and enforce them with composite foreign keys. This makes accidental cross-workspace joins fail at the database boundary. Application code must still authorize every request. Add PostgreSQL row-level security as defense in depth when a stable pooled-connection strategy is implemented; set tenant/workspace context transaction-locally and ensure it cannot leak across pooled requests.

`project_id` is optional for user-level resources but required for project-scoped source material, memories, and workspace artifacts where the UI exposes project isolation. A project may contain several named workspaces only if product semantics require it later; MVP uses a one-project-to-one-primary-workspace mapping to keep residency unambiguous.

## 4. Relational model

### 4.1 ERD

```mermaid
erDiagram
  TENANT ||--o{ WORKSPACE : owns
  WORKSPACE ||--o{ PROJECT : contains
  TENANT ||--o{ AGENT : owns
  AGENT ||--o{ AGENT_VERSION : versions
  TENANT ||--o{ TASK : owns
  WORKSPACE ||--o{ TASK : scopes
  PROJECT o|--o{ TASK : groups
  AGENT_VERSION ||--o{ TASK : selected_by
  TASK ||--o{ RUN : attempts
  RUN ||--o{ STEP : contains
  RUN ||--o{ RUN_EVENT : records
  RUN ||--o{ MODEL_CALL : invokes
  RUN ||--o{ APPROVAL : requests
  RUN ||--o{ ARTIFACT : produces
  RUN ||--o{ USAGE_RECORD : accrues
  STEP ||--o{ TOOL_INVOCATION : invokes
  TOOL ||--o{ TOOL_VERSION : versions
  TOOL_VERSION ||--o{ TOOL_INVOCATION : selected_by
  TENANT ||--o{ WORKER : registers
  WORKER ||--o{ WORKER_LEASE : receives
  RUN ||--o{ WORKER_LEASE : assigned_through
  WORKSPACE ||--o{ DOCUMENT : owns
  DOCUMENT ||--o{ DOCUMENT_REVISION : extracts
  DOCUMENT_REVISION ||--o{ DOCUMENT_CHUNK : splits
  DOCUMENT_CHUNK ||--o{ EMBEDDING : embeds
  WORKSPACE ||--o{ MEMORY : retains
  MEMORY ||--o{ EMBEDDING : embeds
  TENANT ||--o{ CREDENTIAL_REF : configures
  TENANT ||--o{ AUDIT_RECORD : audits
  OUTBOX_EVENT }o--|| RUN : may_reference
```

`OUTBOX_EVENT` has a generic aggregate reference and may point to tasks, runs, approvals, artifacts, or workers; it is not constrained to `RUN` alone. The line is illustrative of an optional relation.

### 4.2 Table inventory and key fields

The following is the MVP logical schema. All IDs are UUID primary keys generated by the application or `gen_random_uuid()`. `created_at` and `updated_at` use `timestamptz(3)`; temporal rows use `deleted_at` only where soft deletion has a defined restoration window. Mutable records include `row_version integer not null default 1` for optimistic concurrency where clients can edit them.

| Table                 | Important fields and types                                                                                                                                                                                                                                                                                                                                                                                      | Constraints and indexes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenants`             | `id uuid`, `slug text`, `display_name text`, `status tenant_status`, timestamps                                                                                                                                                                                                                                                                                                                                 | `slug` unique; status check; root scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `workspaces`          | `id uuid`, `tenant_id uuid`, `name text`, `residency_region text`, `data_classification text`, `default_placement text`, `settings jsonb`                                                                                                                                                                                                                                                                       | Unique `(tenant_id,id)` and `(tenant_id,name)`; FK tenant; placement check. Residency is immutable once data exists except via controlled migration.                                                                                                                                                                                                                                                                                                                                                                |
| `projects`            | `id uuid`, `tenant_id uuid`, `workspace_id uuid`, `slug text`, `name text`, `description text`, `status text`, `metadata jsonb`                                                                                                                                                                                                                                                                                 | Composite FK `(tenant_id,workspace_id)`; unique `(workspace_id,slug)`; index `(workspace_id,status,updated_at desc)`.                                                                                                                                                                                                                                                                                                                                                                                               |
| `agents`              | `id uuid`, `tenant_id uuid null` (null for system catalog), `slug text`, `display_name text`, timestamps                                                                                                                                                                                                                                                                                                        | Unique `(tenant_id,slug)` with null-safe uniqueness strategy; system and tenant namespaces separated.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `agent_versions`      | `id uuid`, `agent_id uuid`, `version text`, `definition jsonb`, `content_hash bytea`, `published_at timestamptz`, `status text`                                                                                                                                                                                                                                                                                 | Unique `(agent_id,version)`; immutable after publish; JSON schema validated in service; index by agent/status.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `tool_definitions`    | `id uuid`, `tenant_id uuid null`, `slug text`, `display_name text`, timestamps                                                                                                                                                                                                                                                                                                                                  | Unique `(tenant_id,slug)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `tool_versions`       | `id uuid`, `tool_id uuid`, `version text`, `input_schema jsonb`, `output_schema jsonb`, `capabilities text[]`, `placement text`, `risk_level smallint`, `definition_hash bytea`                                                                                                                                                                                                                                 | Unique `(tool_id,version)`; risk range 0–4; immutable once active.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tasks`               | `id uuid`, `tenant_id`, `workspace_id`, `project_id uuid null`, `created_by uuid`, `agent_version_id uuid`, `objective_ref text`, `objective_hash bytea`, `placement placement`, `status task_status`, `idempotency_key text`, `request_hash bytea`, `metadata jsonb`, timestamps                                                                                                                               | Unique `(tenant_id,created_by,idempotency_key)`; composite workspace/project/agent FKs; index `(workspace_id,created_at desc)` and `(workspace_id,status,updated_at desc)`. Objective may be encrypted or stored as an object ref for sensitive tasks.                                                                                                                                                                                                                                                              |
| `runs`                | `id uuid`, `tenant_id`, `workspace_id`, `task_id uuid`, `attempt int`, `status run_status`, `placement placement`, `agent_version_id uuid`, `policy_version text`, `policy_snapshot jsonb`, `model_profile_snapshot jsonb`, `worker_id uuid null`, `lease_id uuid null`, `fencing_token bigint`, `checkpoint_ref text null`, `started_at`, `ended_at`, `error_code text`, `row_version int`                     | Unique `(task_id,attempt)`; composite FK `(tenant_id,workspace_id,task_id)`; active-run partial unique index on `task_id` where status in active states; indexes `(workspace_id,status,created_at)` and `(worker_id,lease_id)`. Terminal state immutable except redaction/deletion metadata.                                                                                                                                                                                                                        |
| `run_steps`           | `id uuid`, `tenant_id`, `workspace_id`, `run_id uuid`, `sequence int`, `attempt int`, `kind step_kind`, `status step_status`, `input_ref text`, `output_ref text`, `input_hash bytea`, `output_hash bytea`, `started_at`, `ended_at`, `error jsonb`                                                                                                                                                             | Unique `(run_id,sequence,attempt)`; composite FK to run; index `(run_id,sequence)`; bounded error schema and redaction.                                                                                                                                                                                                                                                                                                                                                                                             |
| `run_events`          | `id uuid`, `tenant_id`, `workspace_id`, `run_id uuid`, `sequence bigint`, `event_type text`, `schema_version int`, `occurred_at timestamptz`, `data jsonb`, `payload_ref text null`, `trace_id text null`                                                                                                                                                                                                       | Unique `(run_id,sequence)` and `(id)`; composite FK; index `(workspace_id,run_id,sequence)`; append-only. Monthly range partition only after size warrants it.                                                                                                                                                                                                                                                                                                                                                      |
| `outbox_events`       | `id uuid`, `tenant_id`, `aggregate_type text`, `aggregate_id uuid`, `aggregate_sequence bigint`, `event_type text`, `schema_version int`, `payload jsonb`, `created_at`, `published_at timestamptz null`, `attempts int`, `last_error text null`                                                                                                                                                                | Unique `(aggregate_type,aggregate_id,aggregate_sequence)`; partial index on unpublished `(created_at)`; payload contains references, not secrets or unbounded text.                                                                                                                                                                                                                                                                                                                                                 |
| `workers`             | `id uuid`, `tenant_id`, `kind worker_kind`, `display_name text`, `protocol_version text`, `capabilities text[]`, `placement text`, `status text`, `last_heartbeat_at`, `last_heartbeat_sequence bigint`, `metadata jsonb`                                                                                                                                                                                       | Unique `(tenant_id,id)`; heartbeat index `(tenant_id,status,last_heartbeat_at)`; capabilities are hints, not authorization.                                                                                                                                                                                                                                                                                                                                                                                         |
| `worker_lease`        | `id uuid`, `tenant_id uuid`, `workspace_id uuid`, `run_id uuid`, `worker_id uuid`, `fencing_token bigint`, `issued_at timestamptz`, `expires_at timestamptz`, `released_at timestamptz null`, `last_renewed_at timestamptz`, `release_reason text null`                                                                                                                                                         | Composite FKs `(tenant_id,workspace_id,run_id)` to run and `(tenant_id,worker_id)` to worker; unique `(run_id,fencing_token)`; partial unique index on `run_id WHERE released_at IS NULL` (also require `expires_at > now()` in allocation logic; time-dependent predicates cannot be index predicates); index `(worker_id,expires_at)` and `(workspace_id,expires_at)`; renewal conditional on current fencing token and non-expired lease. Expired rows are closed by the reaper before the next lease is issued. |
| `tool_invocations`    | `id uuid`, `tenant_id`, `workspace_id`, `run_id uuid`, `step_id uuid`, `tool_version_id uuid`, `call_key text`, `action_digest bytea`, `status text`, `input_ref text`, `output_ref text`, `input_hash bytea`, `output_hash bytea`, `started_at`, `ended_at`, `retry_of uuid null`                                                                                                                              | Unique `(run_id,call_key)`; composite FKs; index `(run_id,started_at)`; never persist secret-bearing raw values without encryption and redaction policy.                                                                                                                                                                                                                                                                                                                                                            |
| `approvals`           | `id uuid`, `tenant_id`, `workspace_id`, `run_id uuid`, `step_id uuid null`, `action text`, `summary text`, `action_digest bytea`, `policy_version text`, `status approval_status`, `expires_at`, `decided_by uuid null`, `decided_at`, `decision_comment text null`, `row_version int`                                                                                                                          | Composite FK to run; partial index pending `(workspace_id,expires_at)`; decision CAS on `row_version`; digest and policy version immutable.                                                                                                                                                                                                                                                                                                                                                                         |
| `artifacts`           | `id uuid`, `tenant_id`, `workspace_id`, `project_id uuid null`, `run_id uuid null`, `step_id uuid null`, `logical_path text`, `media_type text`, `byte_size bigint`, `sha256 bytea`, `storage_backend text`, `object_key text`, `residency_region text`, `classification text`, `provenance jsonb`, `created_at`, `deleted_at`                                                                                  | Unique `(workspace_id,sha256,logical_path)` as policy allows; FK scope; checks size >=0 and path canonical; indexes `(workspace_id,created_at desc)` and `(run_id)`; object key never returned to client.                                                                                                                                                                                                                                                                                                           |
| `documents`           | `id uuid`, `tenant_id`, `workspace_id`, `project_id uuid null`, `artifact_id uuid`, `source_uri text null`, `canonical_source_id text null`, `title text`, `authors jsonb`, `published_at date null`, `ingested_at`, `license text null`, `status text`, `metadata jsonb`                                                                                                                                       | Unique `(workspace_id,canonical_source_id)` where non-null; FK artifact and scope; index `(project_id,ingested_at desc)`, GIN on selected metadata.                                                                                                                                                                                                                                                                                                                                                                 |
| `document_revisions`  | `id uuid`, `tenant_id`, `workspace_id`, `document_id uuid`, `revision int`, `extractor_name text`, `extractor_version text`, `content_hash bytea`, `text_object_key text`, `page_count int`, `language text`, `status text`, `created_at`                                                                                                                                                                       | Unique `(document_id,revision)`; immutable; index `(document_id,created_at desc)`; raw extraction output in object store when large.                                                                                                                                                                                                                                                                                                                                                                                |
| `document_chunks`     | `id uuid`, `tenant_id`, `workspace_id`, `project_id uuid null`, `document_id uuid`, `revision_id uuid`, `ordinal int`, `text_content text`, `content_hash bytea`, `token_count int`, `locator jsonb`, `metadata jsonb`, `search_vector tsvector`                                                                                                                                                                | Unique `(revision_id,ordinal)`; composite scope FKs; GIN on `search_vector`; B-tree on `(workspace_id,project_id,document_id)`; text bounded (e.g. 12k chars target, 20k hard limit).                                                                                                                                                                                                                                                                                                                               |
| `embeddings`          | `id uuid`, `tenant_id`, `workspace_id`, `chunk_id uuid null`, `memory_id uuid null`, `embedding_model text`, `model_revision text`, `dimensions smallint`, `content_hash bytea`, `embedding vector(D)`, `created_at`                                                                                                                                                                                            | Exactly one source FK; unique `(chunk_id,embedding_model,model_revision)` or memory equivalent; vector dimension must match model family/table; ANN index per dimension/model cohort.                                                                                                                                                                                                                                                                                                                               |
| `memories`            | `id uuid`, `tenant_id`, `workspace_id`, `project_id uuid null`, `scope_kind text`, `scope_id uuid`, `kind text`, `content text`, `content_hash bytea`, `provenance jsonb`, `sensitivity text`, `promoted_by uuid`, `expires_at`, `supersedes_id uuid null`, `created_at`, `deleted_at`                                                                                                                          | Check scope/project consistency; index `(workspace_id,project_id,kind,created_at desc)` and expiry partial index; only explicit promotion to durable semantic/project memory.                                                                                                                                                                                                                                                                                                                                       |
| `model_calls`         | `id uuid`, `tenant_id`, `workspace_id`, `run_id uuid`, `step_id uuid`, `provider text`, `model text`, `provider_request_id text null`, `request_ref text`, `response_ref text`, `request_hash bytea`, `response_hash bytea`, `status text`, `started_at`, `ended_at`, `error_code text null`, `input_tokens bigint null`, `output_tokens bigint null`, `cached_tokens bigint null`, `pricing_version text null` | Composite FK; unique `(provider,provider_request_id)` where non-null; indexes `(run_id,started_at)`, `(workspace_id,started_at desc)`; raw request/response optional and policy-retained.                                                                                                                                                                                                                                                                                                                           |
| `usage_records`       | `id uuid`, `tenant_id uuid`, `workspace_id uuid`, `run_id uuid`, `model_call_id uuid null`, `tool_invocation_id uuid null`, `meter text`, `quantity numeric(20,8)`, `unit text`, `estimated_cost numeric(20,8) null`, `currency char(3)`, `pricing_source text`, `recorded_at`                                                                                                                                  | Exactly one source reference where applicable; immutable append; indexes `(workspace_id,recorded_at desc)`, `(run_id)`; costs are estimates, not billing ledger.                                                                                                                                                                                                                                                                                                                                                    |
| `credential_refs`     | `id uuid`, `tenant_id uuid`, `workspace_id uuid null`, `provider text`, `secret_ref text`, `display_name text`, `scopes text[]`, `created_by uuid`, `rotated_at`, `expires_at`, `status text`, `metadata jsonb`                                                                                                                                                                                                 | Unique scope/provider/name; no secret bytes; strict read access; deletion removes secret externally then tombstones reference.                                                                                                                                                                                                                                                                                                                                                                                      |
| `audit_records`       | `id uuid`, `tenant_id uuid`, `workspace_id uuid null`, `actor_kind text`, `actor_id uuid null`, `action text`, `target_type text`, `target_id uuid null`, `decision text`, `reason_code text`, `request_id text`, `ip_hash bytea null`, `details jsonb`, `created_at`                                                                                                                                           | Append-only; indexes `(tenant_id,created_at desc)`, `(target_type,target_id,created_at)`; payload minimized and redacted.                                                                                                                                                                                                                                                                                                                                                                                           |
| `idempotency_records` | `id uuid`, `tenant_id uuid`, `actor_id uuid`, `operation text`, `key text`, `request_hash bytea`, `response_ref text`, `created_at`, `expires_at`                                                                                                                                                                                                                                                               | Unique `(tenant_id,actor_id,operation,key)`; TTL cleanup; persist original result long enough for client retry contract.                                                                                                                                                                                                                                                                                                                                                                                            |

Recommended PostgreSQL enums are `task_status`, `run_status`, `step_kind`, `step_status`, `approval_status`, `worker_kind`, `placement`, and `artifact_classification`. Use `text` for provider/tool-specific labels that evolve without a schema deployment. State transitions remain service-validated and guarded by conditional updates; DB check constraints reject impossible values, but should not encode a transition graph that must evolve frequently.

### 4.3 Foreign keys and deletion behavior

Use `ON DELETE RESTRICT` for published versions, completed runs, approvals, and audit-linked entities. Use `ON DELETE CASCADE` only for truly dependent derived rows in a controlled hard-delete transaction (for example, embeddings when deleting their chunk). For user/workspace deletion, perform an asynchronous lifecycle operation: mark deletion requested, block new access, delete object versions and secret references, delete or anonymize relational data in dependency order, record a minimal deletion audit tombstone, then verify via inventory. Soft deletion is not privacy deletion; retention windows and backups must be handled separately.

For every tenant-owned FK where isolation matters, use a composite unique key on parent `(tenant_id,id)` and composite FK `(tenant_id,parent_id)` on child. Add workspace to these keys for workspace-bound entities. Prisma can model many compound relations, but generated SQL must be inspected and explicit migration SQL added where Prisma does not express a required partial index or check.

## 5. Prisma and migration strategy

Use Prisma ORM for transactional CRUD and typed JSON/domain rows. Pin Prisma CLI and client to the same exact release in the lockfile. Use `prisma migrate deploy` in deployment, never `db push` against shared/production data. Keep migrations forward-only and review generated SQL. Deploy expand/contract changes: add nullable columns/indexes, deploy dual-compatible application code, backfill in bounded batches, then enforce constraints and remove old fields in a later release.

Enable pgvector in a hand-reviewed migration (`CREATE EXTENSION IF NOT EXISTS vector`). Prisma support for the chosen pgvector release must be verified before implementation. If the pinned Prisma version cannot represent `vector`, isolate it as a raw-SQL managed table or column with `$queryRaw`/`$executeRaw` in a dedicated repository; do not make ordinary API handlers hand-build SQL. Check extension availability in local dev, CI, backups, and managed DB before adopting vector columns. Keep raw migrations that create extension, `tsvector`, partial/GIN/ANN indexes, RLS policies, and triggers in source control.

### 5.1 Illustrative Prisma core

This excerpt shows ownership and the key run relations. It is intentionally not a substitute for generated migrations; the full DDL needs composite tenant/workspace FKs, partial uniqueness, check constraints, and pgvector SQL migration described above.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Placement { LOCAL_ONLY CLOUD_ONLY EITHER HYBRID }
enum TaskStatus { QUEUED ACTIVE WAITING_APPROVAL SUCCEEDED FAILED CANCELLED }
enum RunStatus { QUEUED PROVISIONING RUNNING WAITING_APPROVAL PAUSED SUCCEEDED FAILED CANCELLED EXPIRED }
enum StepKind { MODEL TOOL APPROVAL BACKEND EVALUATION }
enum StepStatus { PENDING RUNNING WAITING_APPROVAL SUCCEEDED FAILED SKIPPED CANCELLED }
enum ApprovalStatus { PENDING APPROVED REJECTED EXPIRED CANCELLED }

model Tenant {
  id        String      @id @default(uuid()) @db.Uuid
  slug      String      @unique
  name      String
  workspaces Workspace[]
  createdAt DateTime    @default(now()) @map("created_at") @db.Timestamptz(3)
  @@map("tenants")
}

model Workspace {
  id               String   @id @default(uuid()) @db.Uuid
  tenantId         String   @map("tenant_id") @db.Uuid
  tenant           Tenant   @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  name             String
  residencyRegion  String   @map("residency_region")
  defaultPlacement Placement @default(LOCAL_ONLY) @map("default_placement")
  projects         Project[]
  tasks            Task[]
  @@unique([tenantId, id])
  @@unique([tenantId, name])
  @@map("workspaces")
}

model Project {
  id          String    @id @default(uuid()) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  workspaceId String    @map("workspace_id") @db.Uuid
  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Restrict)
  slug        String
  name        String
  tasks       Task[]
  createdAt   DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
  @@unique([workspaceId, slug])
  @@index([workspaceId, createdAt(sort: Desc)])
  @@map("projects")
}

model Task {
  id             String     @id @default(uuid()) @db.Uuid
  tenantId       String     @map("tenant_id") @db.Uuid
  workspaceId    String     @map("workspace_id") @db.Uuid
  projectId      String?    @map("project_id") @db.Uuid
  workspace      Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Restrict)
  project        Project?   @relation(fields: [projectId], references: [id], onDelete: Restrict)
  objectiveRef   String     @map("objective_ref")
  objectiveHash  Bytes      @map("objective_hash")
  placement      Placement
  status         TaskStatus @default(QUEUED)
  createdBy      String     @map("created_by") @db.Uuid
  idempotencyKey String     @map("idempotency_key")
  requestHash    Bytes      @map("request_hash")
  runs           Run[]
  createdAt      DateTime   @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt      DateTime   @updatedAt @map("updated_at") @db.Timestamptz(3)
  @@unique([tenantId, createdBy, idempotencyKey])
  @@index([workspaceId, status, updatedAt(sort: Desc)])
  @@map("tasks")
}

model Run {
  id          String    @id @default(uuid()) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  workspaceId String    @map("workspace_id") @db.Uuid
  taskId      String    @map("task_id") @db.Uuid
  task        Task      @relation(fields: [taskId], references: [id], onDelete: Restrict)
  attempt     Int
  status      RunStatus @default(QUEUED)
  placement   Placement
  policyVersion String  @map("policy_version")
  policySnapshot Json   @map("policy_snapshot")
  workerId    String?   @map("worker_id") @db.Uuid
  leaseId     String?   @map("lease_id") @db.Uuid
  fencingToken BigInt  @default(0) @map("fencing_token")
  workerLeases WorkerLease[]
  steps       RunStep[]
  events      RunEvent[]
  approvals   Approval[]
  createdAt   DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
  startedAt   DateTime? @map("started_at") @db.Timestamptz(3)
  endedAt     DateTime? @map("ended_at") @db.Timestamptz(3)
  @@unique([taskId, attempt])
  @@index([workspaceId, status, createdAt])
  @@map("runs")
}

model Worker {
  id                    String        @id @default(uuid()) @db.Uuid
  tenantId              String        @map("tenant_id") @db.Uuid
  kind                  String
  displayName           String        @map("display_name")
  protocolVersion       String        @map("protocol_version")
  capabilities          String[]
  placement             String
  status                String
  lastHeartbeatAt       DateTime?     @map("last_heartbeat_at") @db.Timestamptz(3)
  lastHeartbeatSequence BigInt        @default(0) @map("last_heartbeat_sequence")
  leases                WorkerLease[]
  @@unique([tenantId, id])
  @@index([tenantId, status, lastHeartbeatAt])
  @@map("workers")
}

model WorkerLease {
  id              String    @id @default(uuid()) @db.Uuid
  tenantId        String    @map("tenant_id") @db.Uuid
  workspaceId     String    @map("workspace_id") @db.Uuid
  runId           String    @map("run_id") @db.Uuid
  workerId        String    @map("worker_id") @db.Uuid
  run             Run       @relation(fields: [runId], references: [id], onDelete: Restrict)
  worker          Worker    @relation(fields: [workerId], references: [id], onDelete: Restrict)
  fencingToken    BigInt    @map("fencing_token")
  issuedAt        DateTime  @default(now()) @map("issued_at") @db.Timestamptz(3)
  expiresAt       DateTime  @map("expires_at") @db.Timestamptz(3)
  releasedAt      DateTime? @map("released_at") @db.Timestamptz(3)
  lastRenewedAt   DateTime  @default(now()) @map("last_renewed_at") @db.Timestamptz(3)
  releaseReason   String?   @map("release_reason")
  @@unique([runId, fencingToken])
  @@index([workerId, expiresAt])
  @@index([workspaceId, expiresAt])
  @@map("worker_lease")
}

model RunStep {
  id          String    @id @default(uuid()) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  workspaceId String    @map("workspace_id") @db.Uuid
  runId       String    @map("run_id") @db.Uuid
  run         Run       @relation(fields: [runId], references: [id], onDelete: Restrict)
  sequence    Int
  attempt     Int       @default(1)
  kind        StepKind
  status      StepStatus @default(PENDING)
  inputRef    String?   @map("input_ref")
  outputRef   String?   @map("output_ref")
  startedAt   DateTime? @map("started_at") @db.Timestamptz(3)
  endedAt     DateTime? @map("ended_at") @db.Timestamptz(3)
  @@unique([runId, sequence, attempt])
  @@index([runId, sequence])
  @@map("run_steps")
}

model RunEvent {
  id            String   @id @default(uuid()) @db.Uuid
  tenantId      String   @map("tenant_id") @db.Uuid
  workspaceId   String   @map("workspace_id") @db.Uuid
  runId         String   @map("run_id") @db.Uuid
  run           Run      @relation(fields: [runId], references: [id], onDelete: Restrict)
  sequence      BigInt
  eventType     String   @map("event_type")
  schemaVersion Int      @map("schema_version")
  data          Json
  occurredAt    DateTime @default(now()) @map("occurred_at") @db.Timestamptz(3)
  @@unique([runId, sequence])
  @@index([workspaceId, runId, sequence])
  @@map("run_events")
}

model Approval {
  id            String         @id @default(uuid()) @db.Uuid
  tenantId      String         @map("tenant_id") @db.Uuid
  workspaceId   String         @map("workspace_id") @db.Uuid
  runId         String         @map("run_id") @db.Uuid
  run           Run            @relation(fields: [runId], references: [id], onDelete: Restrict)
  action        String
  summary       String
  actionDigest  Bytes          @map("action_digest")
  policyVersion String         @map("policy_version")
  status        ApprovalStatus @default(PENDING)
  expiresAt     DateTime       @map("expires_at") @db.Timestamptz(3)
  decidedBy     String?        @map("decided_by") @db.Uuid
  decidedAt     DateTime?      @map("decided_at") @db.Timestamptz(3)
  rowVersion    Int            @default(1) @map("row_version")
  @@index([workspaceId, status, expiresAt])
  @@map("approvals")
}
```

Compound relation fields should be added where needed after confirming Prisma's generated SQL carries `tenant_id` and `workspace_id` through the FK. The abbreviated relations above focus on readability. Preserve SQL migrations in source control and compare them to Prisma schema with migration review in CI.

The `worker_lease` table is lease history, not just a current-worker pointer. The `runs.worker_id`, `runs.lease_id`, and `runs.fencing_token` fields are a denormalized current-lease projection used for fast conditional updates; update them in the same transaction as lease issuance, renewal, release, or reassignment. Enforce one unreleased lease per run with a hand-written partial unique index:

```sql
CREATE UNIQUE INDEX worker_lease_one_unreleased_per_run
  ON worker_lease (run_id)
  WHERE released_at IS NULL;
```

Before issuing a replacement, a lease reaper marks expired rows released, increments the run's fencing token, and creates the new lease in one transaction. Do not put `expires_at > now()` in the partial-index predicate because index predicates must be immutable; application allocation must check expiry while holding the run row lock.

## 6. pgvector, chunking, and retrieval

### 6.1 Embedding contract and versioning

An embedding is derived from a specific normalized text revision. Store `embedding_model`, provider, model revision, dimension, normalization version, content hash, and creation time with every vector. A model or preprocessing change creates a new embedding generation; never overwrite a vector in a way that makes old results uninterpretable. Query only against compatible dimensions/model generations. During a model migration, dual-write new embeddings or backfill a parallel generation, compare quality, then switch the active generation and remove stale vectors after a rollback window.

Avoid one unconstrained vector column with mixed dimensions. For MVP pick one embedding model and one fixed dimension (symbol `D` in this document), then use a `vector(D)` column and an index for that cohort. If supporting a second dimension, use a separate table/partition or a model-cohort-specific table and index. A generic `vector` column may be stored, but ANN indexing and query planning become harder to reason about; only use it when the version-qualified pgvector capabilities and indexing behavior are validated.

### 6.2 Document extraction and chunking

The Python service produces versioned extraction output containing normalized text plus locators (page, section, paragraph, table, character offsets). Persist the source binary as an immutable artifact. Persist extraction revision metadata in PostgreSQL; put full extracted text in object storage when it is large. Store chunks in PostgreSQL when they are bounded and are the retrieval unit. This gives lexical indexes, metadata filters, and vectors a common row and allows citations to resolve through stable source locators.

Initial chunker defaults (tune on real PDFs and code):

- Research prose: 500–900 tokens per chunk, 80–120 token overlap; preserve heading and page boundaries when possible.
- Code: split by parser-aware symbol/file boundaries; retain repo-relative path, symbol, language, commit/snapshot ID, and line range. Never use prose overlap across unrelated symbols.
- Tables: preserve table as a unit when small; otherwise split by row groups while repeating column headers.
- Store tokenizer name/version and chunker version in revision metadata. Keep chunk text under a hard database limit and use object refs for unusually large segments.
- Do not embed empty, boilerplate, or extraction-corrupt chunks. Keep rejected-chunk reason in extraction diagnostics.

### 6.3 Metadata filtering and hybrid retrieval

Every query begins with an authorized relational scope: tenant, workspace, project, document status, classification, and allowed memory sensitivity. Apply filters before ranking; never retrieve globally then filter in application memory. Use PostgreSQL full-text search (`tsvector` with GIN) for lexical retrieval and pgvector cosine or inner-product distance for semantic retrieval. Candidate sets can be fused using reciprocal rank fusion (RRF), followed by an optional reranker. Keep source type and trust level in metadata so external text is not mistaken for trusted instructions.

Illustrative SQL for a single compatible embedding cohort:

```sql
-- $1 is the workspace UUID, $2 optional project UUID, $3 vector(D), $4 max results
WITH semantic AS (
  SELECT c.id, c.document_id, c.revision_id, c.ordinal, c.text_content,
         c.locator, c.metadata,
         row_number() OVER (ORDER BY e.embedding <=> $3::vector) AS rank
  FROM document_chunks c
  JOIN embeddings e ON e.chunk_id = c.id
  JOIN documents d ON d.id = c.document_id
  WHERE c.workspace_id = $1::uuid
    AND ($2::uuid IS NULL OR c.project_id = $2::uuid)
    AND d.status = 'READY'
    AND e.embedding_model = 'embed-model-name'
    AND e.model_revision = 'revision-id'
  ORDER BY e.embedding <=> $3::vector
  LIMIT 80
), lexical AS (
  SELECT c.id, c.document_id, c.revision_id, c.ordinal, c.text_content,
         c.locator, c.metadata,
         row_number() OVER (ORDER BY c.search_vector
           @@ websearch_to_tsquery('english', $5) DESC,
           ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $5)) DESC) AS rank
  FROM document_chunks c
  WHERE c.workspace_id = $1::uuid
    AND ($2::uuid IS NULL OR c.project_id = $2::uuid)
    AND c.search_vector @@ websearch_to_tsquery('english', $5)
  LIMIT 80
), fused AS (
  SELECT id, document_id, revision_id, ordinal, text_content, locator, metadata,
         sum(1.0 / (60 + rank)) AS score
  FROM (
    SELECT *, rank FROM semantic
    UNION ALL
    SELECT *, rank FROM lexical
  ) candidates
  GROUP BY id, document_id, revision_id, ordinal, text_content, locator, metadata
)
SELECT * FROM fused ORDER BY score DESC LIMIT $4;
```

Production SQL should ensure lexical ordering uses `ts_rank_cd` directly (the abbreviated CTE highlights the two ranked candidate streams); validate the exact query plan and parameter types. Apply RLS/scope context as defense in depth. Add filters such as `source_type`, date range, author, language, and classification only when backed by common query needs and suitable GIN/B-tree indexes; avoid indexing arbitrary JSON keys. Use `EXPLAIN (ANALYZE, BUFFERS)` against representative tenant sizes.

### 6.4 pgvector indexes and tuning

For small collections, exact distance scan with a B-tree scope filter can be simplest and often gives best recall. When latency becomes material, choose an ANN index after testing recall/latency on the actual filter selectivity:

- HNSW is a practical default for interactive retrieval where memory overhead is acceptable. Build with cosine ops (`vector_cosine_ops`) for cosine distance; tune `m`, `ef_construction`, and per-query `hnsw.ef_search` against recall.
- IVFFlat requires a representative data set and maintenance/retraining considerations; it can be useful at larger scale with controlled lists/probes, but do not select it merely by habit.
- ANN filters may reduce candidate yield when workspace/project filters are selective. Over-fetch, use iterative scans if supported by the pinned pgvector release, or partition by high-value scope. Verify release-specific behavior.
- HNSW indexes are not free: monitor index size, build time, write amplification, cache hit rate, and vacuum behavior. Keep a path to rebuild from content and embeddings.

Version qualification: pgvector syntax, iterative scans, parallel index build support, and Prisma mapping evolve. Pin a compatible PostgreSQL + pgvector release in deployment, migration tests, and recovery runbooks; consult that release's official documentation before enabling advanced options. Do not assume a feature from a newer release exists on the managed service.

### 6.5 Query example and retrieval contract

The context service accepts `{workspaceId, projectId?, query, allowedKinds, allowedSensitivity, topK, filters}`. It verifies caller authorization; embeds the query with the active embedding generation; retrieves lexical and vector candidates under scope; fuses ranks; optionally reranks; deduplicates near-identical chunks; returns content plus source references, locator, retrieval timestamp, score components, embedding generation, and trust/sensitivity labels. It records retrieval provenance in the run context snapshot, not a copied opaque cache alone.

## 7. Object storage and artifacts

Use S3-compatible object storage (or a cloud provider's equivalent) for source uploads, generated files, large model/tool payloads, checkpoints, and oversized extracted text. Store only object metadata and a non-public storage key in PostgreSQL. Use immutable, content-addressed keys or versioned objects, for example `tenant/<opaque>/workspace/<opaque>/sha256/<digest>`, with server-side encryption and bucket versioning where available. The object key is never an authorization token.

Upload flow: create a pending artifact row and short-lived single-purpose upload URL; client/worker uploads with a size and content-type limit; API verifies object existence, byte count, checksum and malware policy; then transactionally marks artifact ready and appends event/outbox. Failed uploads remain quarantined and are garbage-collected after a short grace period. Downloads resolve artifact ID through authorization, then issue a short-lived scoped URL or proxy bytes. Workers get only per-job object permissions and expiry-bounded references.

Local workspaces may retain source files on disk. The local daemon maintains a content-addressed artifact cache and sends manifests/checksums; it uploads only artifacts explicitly allowed by placement policy. A workspace manifest records local/cloud copies, sync generation, source snapshot, content hash, and transfer audit. Do not model a mutable shared filesystem across local and cloud workers.

Small structured outputs (e.g. under 32 KiB and safe to query) can be in JSONB. Put large prompt transcripts, model responses, binary files, full document extraction text, and checkpoint blobs in object storage; keep hashes, sizes, schema version, encryption/classification, and retention metadata in PostgreSQL. Thresholds are operational defaults to benchmark, not permanent protocol limits.

## 8. Redis and BullMQ

Redis/BullMQ currently carries run-dispatch jobs only; PostgreSQL remains authoritative for run state, dispatch generation, lease history and fencing. Queue messages carry `{jobId, runId, workspaceId, attempt, dispatchGeneration, leaseRequestId, schemaVersion}` and references; they do not carry full prompts, private documents, credentials, or authoritative run status. A consumer loads current run state from PostgreSQL and rejects stale attempt/generation/lease data.

Use the transactional outbox for the run dispatch intent: in the same PostgreSQL transaction that creates the task/run and durable events, insert the `run.queued` outbox row. The run publisher selects only unpublished `run.queued` rows, enqueues the stable BullMQ job, then marks the row published. A crash after Redis accepts the job but before PostgreSQL records publication may produce at-least-once delivery; stable job IDs and transactional worker claims make duplicates safe. A separate bounded reconciliation restores only `QUEUED` runs with no lease history and a durable `run.queued` intent. It does not create generations or mutate run state. Expired or absent leases on `PROVISIONING`/`RUNNING` runs are not currently recoverable: checkpoint compatibility, retry/budget, policy/placement and worker-protocol eligibility must become durable first. BullMQ retained failed/completed jobs currently count as present; retry policy for retained failures is a separate contract.

The current outbox `published_at` field represents the run-queue delivery only. It must not be shared by independent event consumers as a global completion flag. Generic typed event routing, per-destination delivery state, retry scheduling and dead-letter handling are a separate proposed follow-up; see [Implementation-Roadmap.md](./Implementation-Roadmap.md#generic-outbox-follow-up) and [fault_isolated_outbox_event_dispatch.md](./fault_isolated_outbox_event_dispatch.md).

Never keep only in Redis: task/run/step status, approval decisions, run events needed for recovery/audit, idempotency results, leases/fencing authority, worker registration needed to validate identity, artifact manifests, document/chunk metadata, memory, usage, or checkpoints required for resumption. Redis flush/rebuild must not lose a user-visible result or make a privileged action execute twice without idempotency protection.

## 9. Transaction, event, and execution boundaries

Keep database transactions short and free of remote calls. Use serializable isolation only where required; ordinary CRUD can use read committed plus row locks/conditional updates. Never hold a transaction while calling a model, tool, object store, worker, or user approval interface.

### 9.1 Create and dispatch a task

1. Validate request and authorize workspace, project, agent version, placement, and artifact access.
2. In one DB transaction, insert or resolve idempotency record; create task; create initial run with immutable profile/policy snapshots; append `task.created` and `run.queued` events with per-aggregate sequence; insert outbox dispatch event.
3. Commit. Outbox publisher enqueues a small reference message.
4. Worker claims a lease. Its transaction locks the run, validates the persisted dispatch generation and lease request, transitions a first claim from `QUEUED` to `PROVISIONING`, allocates a fencing token, and creates the lease. Broader provisioning/running recovery is deferred until eligibility inputs are persisted.
5. Worker reports step/event mutations using idempotency keys and current fencing token. Control plane validates and commits them.

### 9.2 Persist step results and resume

The worker first writes large outputs to a pending object key and verifies checksum. In a transaction, insert/update step attempt, invocation/model-call rows, output manifest or verified object reference, usage ledger entries, run event sequence, and outbox notification. Only then expose the result to later steps. On crash before commit, orphan objects are cleaned; on crash after commit, the worker can safely replay the same event ID and receive the committed outcome. A checkpoint includes runtime protocol/version, exact agent/tool/model/policy snapshots, completed step references, cursor, and state checksum. Durable checkpoint metadata is committed in PostgreSQL; large serialized state is object-backed.

### 9.3 Approval

Create approval and transition run/step to waiting in one transaction. The action digest covers normalized action, exact arguments or their secure content hash, target workspace/path, policy version, and relevant capability scope. On decision, use `UPDATE ... WHERE status='PENDING' AND row_version=? AND expires_at>now()`; record actor/decision and audit event; only then resume through the scheduler. A changed action requires a fresh approval.

### 9.4 Event sequencing and delivery

Allocate monotonic sequence numbers per aggregate under a row lock or dedicated aggregate counter. Events are append-only and carry event schema version. Run-job delivery is at least once and deduplicated by stable job ID; SSE reads the durable PostgreSQL event stream using `Last-Event-ID`. Redis pub/sub may wake an SSE reader but is not the event history. General-purpose event consumers require their own delivery ownership/state and idempotency contract before use. Keep event payloads small and safe; large data uses references.

## 10. Local workspace sync and data residency

The local daemon is a first-class data boundary. Pairing creates a worker identity and explicit folder grants. A run envelope contains workspace/project IDs, approved logical paths, immutable source snapshot IDs, policy version, placement, and permitted object refs. The daemon reports checksums and transfer manifests. The cloud must not request a local path or turn a local-only run into cloud work. Hybrid execution transfers named immutable artifacts or patches after policy evaluation and audit; no implicit bidirectional sync.

Before sending a payload to cloud, evaluate workspace residency, classification, user preference, provider region, model/tool provider, and any data processing policy. Store residency region and classification on object metadata and searchable records; route object storage and backups accordingly. Local-only data may still leave the machine through an allowed model provider unless the model route is local; policy must cover model egress as well as worker placement. Store model-call egress decision and provider region with call metadata.

Credentials are references to an OS keychain for local workers or a cloud secret manager for hosted workers. Mint short-lived scoped access at dispatch time, pass it through an authenticated channel, never persist it in job payloads, traces, event JSON, or object metadata. Rotate/revoke by credential reference and audit the lifecycle.

## 11. Idempotency, retries, and failure recovery

- Task creation key is unique by tenant, actor, operation, and client key. Reusing the same key and body returns the original task; same key with a different canonical request hash returns conflict.
- Each step attempt is durable and distinct. A retry does not erase failed attempts; it increments attempt or creates a new run per domain semantics.
- Tool invocation keys derive from run, step attempt, model call, and tool call ID. For idempotent tools, safe replay returns the stored outcome. For non-idempotent external effects with an uncertain timeout, mark `OUTCOME_UNKNOWN`, reconcile with the target if supported, or require approval before retrying.
- Provider retries use bounded exponential backoff with jitter, respect provider retry hints, and are charged against run deadlines/budgets. Record each actual model call and provider request ID.
- Worker leases have expiry and monotonically increasing fencing tokens. Stale workers cannot write after reassignment. The current worker integration defers recovery of expired in-progress runs; it does not yet establish a coherent terminal-result/lease-finalization lifecycle. Local-only work must enter a durable paused/recoverable state if its daemon disconnects.
- Queue delivery is at least once. State transitions use conditional writes and idempotency; do not claim exactly-once execution.
- Cancellation is durable in PostgreSQL and signaled through queue/worker transport. Workers acknowledge cancellation and revoke subprocess/credential access; a timeout reconciler marks abandoned leases.

## 12. Privacy, retention, deletion, and archival

Set separate retention classes for: account/configuration, task metadata, full event history, model/tool payloads, source documents, generated artifacts, embeddings, audit records, and traces. MVP defaults should be configurable per workspace and shown to the user; do not assume indefinite retention for raw prompts or external-source copies. Retain hashes and minimal provenance longer only when policy permits.

Deletion workflow: record request and scope; block reads/writes; cancel active runs; revoke credentials; remove object versions and local synced copies where reachable; delete derived chunks/embeddings before source rows; purge payload refs and object keys; retain only legally/operationally required minimal audit tombstone; verify object inventory and database scope; report backup expiry behavior. Backups are immutable snapshots and cannot be surgically edited: communicate their expiry window, prevent restoration from re-exposing deleted data via a deletion ledger/replay process, and ensure deletion markers are applied after restore.

Archive closed tasks by partition/age or move cold payloads to cheaper object storage; keep stable metadata and IDs for navigation. Partition run events by month once operational size warrants it; Postgres partitioning complicates global uniqueness and foreign keys, so validate schema and retention jobs before enabling. Never archive pending approvals, active runs, or unverified artifacts.

## 13. Backups, restore, and migrations

Use managed PostgreSQL automated backups plus point-in-time recovery (WAL/PITR) and periodic logical exports of critical metadata. Enable object-store versioning and lifecycle controls; keep object inventory/manifests and checksums. Back up Redis only if faster recovery is useful; it remains reconstructible. Back up secret-manager configuration separately without exporting secret values into the database backup.

Define and exercise recovery objectives before production: provisional MVP target RPO ≤ 15 minutes and RTO ≤ 4 hours for the hosted control plane, subject to selected service tier and budget. Test full restore quarterly at first: restore PostgreSQL to an isolated environment, apply the deletion ledger, verify extension/index health, reconcile object references/checksums, rebuild only supported Redis run-dispatch state, and confirm local daemon re-pairing. The restore runbook must explicitly identify in-progress runs that remain deferred; it must not claim full recovery until the eligibility and result lifecycle contracts listed in [Redis and BullMQ](#8-redis-and-bullmq) are implemented. A backup is not accepted until restore succeeds.

Use expand/contract migrations and bounded backfills. Build large indexes concurrently where supported and account for migration-tool transaction behavior. Keep migration locks and application compatibility windows. Test a clean install, upgrade from prior schema, rollback/forward repair plan, and pgvector extension restore on the chosen managed service.

## 14. Capacity and scaling decisions

These are decision triggers to measure, not hard product limits:

| Signal              | Initial response                                                               | Consider next step when sustained                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Relational workload | One PostgreSQL primary; connection pooler; tune indexes and query plans.       | CPU >70% or p95 critical query >200 ms for several weeks after tuning: increase DB tier/read replica for safe read-only workloads.                                                              |
| Run events          | Keep append-only table; batch inserts; bound event payload; archive old rows.  | >50–100 million active event rows or vacuum/restore windows exceed target: monthly partitioning and cold archive.                                                                               |
| Embedding corpus    | pgvector in same PostgreSQL; exact scan initially, ANN after measured latency. | >5–10 million vectors, ANN index/cache exceeds DB budget, recall/latency cannot meet target, or vector maintenance affects OLTP: isolate retrieval workload or evaluate dedicated vector store. |
| Write contention    | Transactional outbox plus row-level run ownership.                             | Sustained lock waits/queue lag from hot aggregates: partition workloads by tenant/workspace or separate event ingestion database.                                                               |
| Object bytes        | Object storage with lifecycle tiering and content hashes.                      | Large analytical scans: external catalog/data lake only when an actual reporting workload justifies it.                                                                                         |
| Queue volume        | Redis/BullMQ with outbox reconciliation.                                       | Durable timers, complex fan-out, long waits, and human workflow recovery become operationally painful: evaluate Temporal or equivalent durable workflow engine.                                 |

Keep OLTP and vector data together while volume and contention remain modest. If vector retrieval becomes a bottleneck, first add a retrieval read replica or separate retrieval schema/database with rebuildable data and versioned index pipeline. Adopt a dedicated vector database only after workload tests show a material improvement in filtered recall, latency, or operational cost; keep PostgreSQL as metadata and authorization source regardless. Database-per-tenant is unnecessary for the personal project; if enterprise residency later requires it, route by workspace catalog and keep a common migration protocol.

## 15. Implementation sequence

### MVP

1. Establish tenant/workspace/project scope, UUIDs, UTC timestamps, enums, composite scope FKs, and versioned agent/tool rows.
2. Implement tasks, runs, run steps, approvals, durable run events, idempotency table, and transactional outbox.
3. Implement worker registry, lease/fencing tokens, usage/model-call/tool-invocation records, and artifact manifests.
4. Add object storage upload/download service with checksum verification, narrow presigned URLs, and lifecycle cleanup.
5. Add documents, extraction revisions, bounded chunks, `tsvector` lexical search, and one pinned embedding generation in pgvector.
6. Add explicit memories with provenance and sensitivity; retrieval returns traceable citations and scope filters.
7. Add credential references, audit log, retention jobs, backup/restore runbook, and reconciliation jobs.
8. Keep Redis/BullMQ as queue delivery; test recovery from empty Redis using durable records.

### Later enhancements

- Row-level security after connection pooling and transaction-local authorization context are proven.
- HNSW or IVFFlat after recall/latency/size benchmarks; second embedding generation with dual-read/write migration.
- Partition/archive high-volume events and usage; cold object lifecycle policies.
- Tenant-specific encryption keys and database/object isolation for regulated residency needs.
- Temporal-style durable workflow orchestration when timer/fan-out semantics outgrow BullMQ reconciliation.
- Dedicated vector store only after benchmark threshold is met; PostgreSQL retains canonical metadata and authorization.
- Data warehouse or analytics replica when usage reporting burdens OLTP.

## 16. Concrete examples

### 16.1 Research document ingest

The user uploads `paper.pdf` to a workspace. The API authorizes the workspace, creates a pending artifact row and scoped upload URL, verifies checksum, and marks it ready. A document row references the artifact. The Python processor emits extraction revision 1 with page locators and extractor version. Chunks are written with stable IDs, text hashes, page/section locators, language, and full-text vectors. The embedding worker writes vectors tagged with model revision and input hash. A run query filters to the same workspace/project and READY documents before hybrid rank fusion. Context snapshot stores selected chunk IDs and locator metadata; the final report citations point to those stable source locations. Reingestion creates revision 2; revision 1 remains available until retention permits removal.

### 16.2 Coding run with explicit local/cloud boundary

A user creates a coding task with `LOCAL_ONLY`. A transaction stores the task, run, event, and outbox dispatch. The daemon obtains a lease and source snapshot hash for the approved repository. It writes tool results and a patch artifact to the object store only if policy allows upload; otherwise content remains in its local artifact cache and PostgreSQL stores the signed manifest/checksum metadata. Daemon loss expires its lease; a stale worker with an old fencing token is rejected. The run pauses and resumes only on an eligible paired daemon. A user-requested transfer to cloud creates an audit record and new policy decision tied to exact artifact hashes.

### 16.3 Redis loss

After Redis data loss, API availability may briefly degrade, but task/run status and history remain queryable from PostgreSQL. The current publisher retries unpublished `run.queued` intents, and the reconciler restores only never-claimed `QUEUED` runs whose stable job is missing and whose durable run-dispatch intent exists. Runs with any lease history are excluded. This is not full Redis-loss recovery: expired `PROVISIONING`/`RUNNING` runs, retained failed BullMQ jobs, checkpoint resume, and policy/retry/protocol eligibility still require implementation and an operational restore drill. Completed results and approvals are not lost when committed to PostgreSQL/object storage first; the current injected worker handler does not yet define that complete lifecycle.

## 17. Open implementation decisions

Confirm the managed PostgreSQL version and pgvector extension version; choose the first embedding model and dimension; define workspace retention defaults and residency region; choose S3-compatible storage and encryption/KMS policy; determine whether task objectives and model payloads are encrypted at application level or through provider-managed storage; and select concrete RPO/RTO based on deployment cost. These choices affect migrations and policy configuration, so capture them as deployment configuration and ADR updates before production data is ingested.

## 18. References and version qualification

This strategy builds on the project's local System Architecture Document and Interface and Domain Specification. PostgreSQL, Prisma, and pgvector behavior is version-sensitive; before implementation, validate exact syntax and features against the pinned official documentation for the deployed releases, especially Prisma's vector support, extension management, ANN indexes, and RLS/connection-pool behavior. The schema and query examples are design guidance and require generated SQL review and workload-specific `EXPLAIN` plans.
