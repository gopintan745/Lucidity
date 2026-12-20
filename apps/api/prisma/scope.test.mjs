import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../../../db/migrations/0001_initial.sql', import.meta.url),
  'utf8',
);
const prismaMigration = readFileSync(
  new URL('./migrations/20261217211612_initial/migration.sql', import.meta.url),
  'utf8',
);
const workerLeaseMigration = readFileSync(
  new URL('../../../db/migrations/0002_worker_leases.sql', import.meta.url),
  'utf8',
);
const prismaWorkerLeaseMigration = readFileSync(
  new URL('./migrations/20261219151000_worker_leases/migration.sql', import.meta.url),
  'utf8',
);
const outboxDeliveryMigration = readFileSync(
  new URL('./migrations/20261220180000_outbox_delivery_contract/migration.sql', import.meta.url),
  'utf8',
);
const schema = readFileSync(new URL('./schema.prisma', import.meta.url), 'utf8');

test('Prisma deploy migration matches the reviewed SQL migration', () => {
  assert.equal(prismaMigration, migration);
  assert.equal(prismaWorkerLeaseMigration, workerLeaseMigration);
});

test('worker leases persist scoped ownership and fencing generations', () => {
  assert.match(workerLeaseMigration, /dispatch_generation INTEGER NOT NULL DEFAULT 1/);
  assert.match(workerLeaseMigration, /fencing_token BIGINT NOT NULL DEFAULT 0/);
  assert.match(workerLeaseMigration, /CREATE TABLE worker_leases/);
  assert.match(workerLeaseMigration, /UNIQUE INDEX worker_leases_one_unreleased_per_run_idx/);
  assert.match(
    workerLeaseMigration,
    /FOREIGN KEY \(tenant_id, workspace_id, run_id\)\s+REFERENCES runs\(tenant_id, workspace_id, id\)/,
  );
  assert.match(schema, /model WorkerLease \{/);
  assert.match(schema, /dispatchGeneration Int\s+@default\(1\)/);
  assert.match(schema, /fencingToken\s+BigInt\s+@default\(0\)/);
  assert.match(
    schema,
    /leaseRequestId\s+String\s+@default\(dbgenerated\("gen_random_uuid\(\)"\)\)/,
  );
  assert.match(workerLeaseMigration, /lease_request_id UUID NOT NULL DEFAULT gen_random_uuid\(\)/);
});

test('outbox delivery contract isolates destination state and consumer idempotency', () => {
  assert.match(
    outboxDeliveryMigration,
    /CREATE TYPE outbox_delivery_status AS ENUM\s*\([\s\S]*'pending'[\s\S]*'processing'[\s\S]*'retry_pending'[\s\S]*'dispatched'[\s\S]*'dead_lettered'/,
  );
  assert.match(outboxDeliveryMigration, /CREATE TABLE outbox_deliveries/);
  assert.match(outboxDeliveryMigration, /UNIQUE \(outbox_event_id, destination\)/);
  assert.match(outboxDeliveryMigration, /locked_by TEXT/);
  assert.match(outboxDeliveryMigration, /lease_expires_at TIMESTAMPTZ\(3\)/);
  assert.match(outboxDeliveryMigration, /claim_generation INTEGER NOT NULL DEFAULT 1/);
  assert.match(outboxDeliveryMigration, /CREATE TABLE outbox_dead_letters/);
  assert.match(outboxDeliveryMigration, /UNIQUE \(tenant_id, outbox_event_id, destination\)/);
  assert.match(outboxDeliveryMigration, /CREATE TABLE outbox_consumer_inbox/);
  assert.match(outboxDeliveryMigration, /UNIQUE \(tenant_id, consumer_name, event_id\)/);
  assert.match(schema, /enum OutboxDeliveryStatus/);
  assert.match(schema, /model OutboxDelivery \{/);
  assert.match(schema, /model OutboxDeadLetter \{/);
  assert.match(schema, /model OutboxConsumerInbox \{/);
  assert.match(schema, /@@unique\(\[outboxEventId, destination\]\)/);
  assert.match(schema, /@@unique\(\[tenantId, consumerName, eventId\]\)/);
});

test('tenant owns workspaces and workspaces own projects', () => {
  assert.match(migration, /CREATE TABLE tenants \(/);
  assert.match(migration, /tenant_id UUID NOT NULL REFERENCES tenants\(id\)/);
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id\)\s+REFERENCES workspaces\(tenant_id, id\)/,
  );
  assert.match(migration, /UNIQUE \(tenant_id, workspace_id, id\)/);
});

test('projects are constrained to the same tenant and workspace', () => {
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, project_id\)\s+REFERENCES projects\(tenant_id, workspace_id, id\)/,
  );
  assert.match(migration, /UNIQUE \(workspace_id, slug\)/);
});

test('runs and run events derive scope through their parent keys', () => {
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, task_id\)\s+REFERENCES tasks\(tenant_id, workspace_id, id\)/,
  );
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, run_id\)\s+REFERENCES runs\(tenant_id, workspace_id, id\)/,
  );
});

test('Prisma models expose the same ownership chain', () => {
  for (const model of ['Tenant', 'Workspace', 'Project', 'Task', 'Run', 'RunEvent']) {
    assert.match(schema, new RegExp(`model ${model} \\{`));
  }
  assert.match(schema, /@@unique\(\[tenantId, id\]\)/);
  assert.match(schema, /@@unique\(\[tenantId, workspaceId, id\]\)/);
  assert.match(
    schema,
    /workspace\s+Workspace\s+@relation\(fields: \[tenantId, workspaceId\], references: \[tenantId, id\]/,
  );
});

test('task and run statuses match the M1 contracts', () => {
  assert.match(
    migration,
    /CREATE TYPE task_status AS ENUM \([\s\S]*'waiting_approval'[\s\S]*'cancelled'/,
  );
  assert.match(
    migration,
    /CREATE TYPE run_status AS ENUM \([\s\S]*'provisioning'[\s\S]*'paused'[\s\S]*'expired'/,
  );
  assert.match(schema, /enum TaskStatus \{[\s\S]*@@map\("task_status"\)/);
  assert.match(schema, /enum RunStatus \{[\s\S]*@@map\("run_status"\)/);
  assert.match(schema, /status\s+TaskStatus\s+@default\(QUEUED\)/);
  assert.match(schema, /status\s+RunStatus\s+@default\(QUEUED\)/);
});

test('run attempt and placement are constrained and indexed', () => {
  assert.match(migration, /attempt INTEGER NOT NULL CHECK \(attempt > 0\)/);
  assert.match(migration, /UNIQUE \(task_id, attempt\)/);
  assert.match(migration, /CREATE UNIQUE INDEX runs_one_nonterminal_per_task_idx/);
  assert.match(
    migration,
    /ON runs\(task_id\)\s+WHERE status IN \('queued', 'provisioning', 'running', 'waiting_approval', 'paused'\)/,
  );
  assert.match(schema, /attempt\s+Int/);
  assert.match(schema, /@@unique\(\[taskId, attempt\]\)/);
});

test('run identity fields cannot be changed after creation', () => {
  assert.match(migration, /CREATE TRIGGER runs_immutable_identity/);
  assert.match(
    migration,
    /NEW\.attempt,[\s\S]*NEW\.placement,[\s\S]*NEW\.agent_version,[\s\S]*NEW\.policy_snapshot/,
  );
  assert.match(migration, /RAISE EXCEPTION 'run attempt identity is immutable'/);
});

test('run events persist the versioned event envelope with bounded data', () => {
  for (const field of [
    'tenantId',
    'workspaceId',
    'runId',
    'sequence',
    'type',
    'schemaVersion',
    'occurredAt',
    'traceId',
    'data',
  ]) {
    assert.match(schema, new RegExp(`\\b${field}\\b`));
  }
  assert.match(migration, /schema_version INTEGER NOT NULL CHECK \(schema_version > 0\)/);
  assert.match(migration, /occurred_at TIMESTAMPTZ\(3\) NOT NULL/);
  assert.match(migration, /trace_id TEXT NOT NULL CHECK \(length\(trace_id\) > 0\)/);
  assert.match(migration, /data JSONB NOT NULL CHECK \(octet_length\(data::text\) <= 65536\)/);
});

test('run event ID and aggregate sequence are unique', () => {
  assert.match(migration, /CREATE TABLE run_events \(\s+id UUID PRIMARY KEY/);
  assert.match(migration, /sequence BIGINT NOT NULL CHECK \(sequence > 0\)/);
  assert.match(migration, /UNIQUE \(run_id, sequence\)/);
  assert.match(schema, /id\s+String\s+@id/);
  assert.match(schema, /@@unique\(\[runId, sequence\]\)/);
});

test('run events reject updates and deletes', () => {
  assert.match(migration, /CREATE TRIGGER run_events_append_only/);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON run_events/);
  assert.match(migration, /CREATE TRIGGER run_events_no_truncate/);
  assert.match(migration, /BEFORE TRUNCATE ON run_events/);
  assert.match(migration, /RAISE EXCEPTION 'run events are append-only'/);
});

test('run steps persist ordered attempts and content references', () => {
  assert.match(migration, /CREATE TYPE step_kind AS ENUM/);
  assert.match(migration, /CREATE TYPE step_status AS ENUM/);
  assert.match(migration, /CREATE TABLE run_steps \([\s\S]*input_ref TEXT[\s\S]*output_ref TEXT/);
  assert.match(migration, /UNIQUE \(run_id, sequence, attempt\)/);
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, run_id\)\s+REFERENCES runs\(tenant_id, workspace_id, id\)/,
  );
  assert.match(schema, /model RunStep \{/);
  assert.match(schema, /@@unique\(\[runId, sequence, attempt\]\)/);
  assert.match(schema, /@@index\(\[runId, sequence\]\)/);
});

test('checkpoints are versioned, content-addressed references loadable by run', () => {
  assert.match(
    migration,
    /CREATE TABLE run_checkpoints \([\s\S]*version INTEGER NOT NULL CHECK \(version > 0\)[\s\S]*step INTEGER NOT NULL CHECK \(step >= 0\)[\s\S]*content_ref TEXT NOT NULL[\s\S]*content_hash BYTEA NOT NULL/,
  );
  assert.match(
    migration,
    /CREATE INDEX run_checkpoints_run_created_idx\s+ON run_checkpoints\(run_id, created_at DESC\)/,
  );
  assert.match(schema, /model RunCheckpoint \{/);
  assert.match(schema, /version\s+Int/);
  assert.match(schema, /step\s+Int/);
  assert.match(schema, /contentRef\s+String\s+@map\("content_ref"\)/);
  assert.match(schema, /checkpoints\s+RunCheckpoint\[\]/);
});

test('outbox dispatch intents are uniquely ordered and efficiently claimable', () => {
  assert.match(migration, /aggregate_sequence BIGINT NOT NULL CHECK \(aggregate_sequence > 0\)/);
  assert.match(migration, /UNIQUE \(aggregate_type, aggregate_id, aggregate_sequence\)/);
  assert.match(
    migration,
    /CREATE INDEX outbox_events_unpublished_idx\s+ON outbox_events\(created_at\)\s+WHERE published_at IS NULL/,
  );
  assert.match(schema, /model OutboxEvent \{/);
  assert.match(schema, /aggregateSequence BigInt\s+@map\("aggregate_sequence"\)/);
  assert.match(schema, /@@unique\(\[aggregateType, aggregateId, aggregateSequence\]\)/);
});
