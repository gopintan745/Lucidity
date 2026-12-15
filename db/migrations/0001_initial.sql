CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE placement AS ENUM ('local', 'cloud', 'hybrid');
CREATE TYPE task_status AS ENUM (
  'queued',
  'active',
  'waiting_approval',
  'succeeded',
  'failed',
  'cancelled'
);
CREATE TYPE run_status AS ENUM (
  'queued',
  'provisioning',
  'running',
  'waiting_approval',
  'paused',
  'succeeded',
  'failed',
  'cancelled',
  'expired'
);
CREATE TYPE step_kind AS ENUM ('model', 'tool', 'approval', 'backend', 'evaluation');
CREATE TYPE step_status AS ENUM (
  'pending',
  'running',
  'waiting_approval',
  'succeeded',
  'failed',
  'skipped',
  'cancelled'
);

CREATE TABLE tenants (
  id UUID PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE workspaces (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  residency_region TEXT NOT NULL DEFAULT 'local',
  default_placement placement NOT NULL DEFAULT 'local',
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE projects (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, workspace_id, id),
  UNIQUE (workspace_id, slug)
);

CREATE TABLE tasks (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  project_id UUID,
  created_by UUID NOT NULL,
  idempotency_key TEXT,
  profile_id TEXT NOT NULL,
  user_message TEXT NOT NULL,
  placement placement NOT NULL,
  status task_status NOT NULL DEFAULT 'queued',
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workspace_id, project_id)
    REFERENCES projects(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, workspace_id, id),
  UNIQUE (tenant_id, created_by, idempotency_key)
);

CREATE TABLE runs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  task_id UUID NOT NULL,
  attempt INTEGER NOT NULL CHECK (attempt > 0),
  status run_status NOT NULL DEFAULT 'queued',
  placement placement NOT NULL,
  agent_version TEXT NOT NULL,
  policy_snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ(3),
  ended_at TIMESTAMPTZ(3),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workspace_id, task_id)
    REFERENCES tasks(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (task_id, attempt),
  UNIQUE (tenant_id, workspace_id, id)
);

CREATE FUNCTION prevent_run_identity_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
    NEW.id,
    NEW.tenant_id,
    NEW.workspace_id,
    NEW.task_id,
    NEW.attempt,
    NEW.placement,
    NEW.agent_version,
    NEW.policy_snapshot,
    NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.id,
    OLD.tenant_id,
    OLD.workspace_id,
    OLD.task_id,
    OLD.attempt,
    OLD.placement,
    OLD.agent_version,
    OLD.policy_snapshot,
    OLD.created_at
  ) THEN
    RAISE EXCEPTION 'run attempt identity is immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runs_immutable_identity
BEFORE UPDATE ON runs
FOR EACH ROW
EXECUTE FUNCTION prevent_run_identity_update();

CREATE TABLE run_steps (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  run_id UUID NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt > 0),
  kind step_kind NOT NULL,
  status step_status NOT NULL DEFAULT 'pending',
  input_ref TEXT CHECK (input_ref IS NULL OR length(input_ref) > 0),
  output_ref TEXT CHECK (output_ref IS NULL OR length(output_ref) > 0),
  input_hash BYTEA,
  output_hash BYTEA,
  started_at TIMESTAMPTZ(3),
  ended_at TIMESTAMPTZ(3),
  error JSONB,
  FOREIGN KEY (tenant_id, workspace_id, run_id)
    REFERENCES runs(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (run_id, sequence, attempt)
);

CREATE TABLE run_checkpoints (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  run_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  step INTEGER NOT NULL CHECK (step >= 0),
  content_ref TEXT NOT NULL CHECK (length(content_ref) > 0),
  content_hash BYTEA NOT NULL CHECK (octet_length(content_hash) > 0),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, workspace_id, run_id)
    REFERENCES runs(tenant_id, workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE run_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  run_id UUID NOT NULL,
  sequence BIGINT NOT NULL CHECK (sequence > 0),
  event_type TEXT NOT NULL CHECK (length(event_type) > 0),
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  occurred_at TIMESTAMPTZ(3) NOT NULL,
  trace_id TEXT NOT NULL CHECK (length(trace_id) > 0),
  data JSONB NOT NULL CHECK (octet_length(data::text) <= 65536),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workspace_id, run_id)
    REFERENCES runs(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (run_id, sequence)
);

CREATE FUNCTION prevent_run_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'run events are append-only'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER run_events_append_only
BEFORE UPDATE OR DELETE ON run_events
FOR EACH ROW
EXECUTE FUNCTION prevent_run_event_mutation();

CREATE TRIGGER run_events_no_truncate
BEFORE TRUNCATE ON run_events
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_run_event_mutation();

CREATE TABLE outbox_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  aggregate_type TEXT NOT NULL CHECK (length(aggregate_type) > 0),
  aggregate_id UUID NOT NULL,
  aggregate_sequence BIGINT NOT NULL CHECK (aggregate_sequence > 0),
  event_type TEXT NOT NULL CHECK (length(event_type) > 0),
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  payload JSONB NOT NULL CHECK (octet_length(payload::text) <= 65536),
  published_at TIMESTAMPTZ(3),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  UNIQUE (aggregate_type, aggregate_id, aggregate_sequence)
);

CREATE INDEX tasks_workspace_status_idx
  ON tasks(workspace_id, status, updated_at DESC);
CREATE INDEX tasks_workspace_created_idx
  ON tasks(workspace_id, created_at DESC);
CREATE INDEX runs_workspace_status_idx
  ON runs(workspace_id, status, created_at);
CREATE UNIQUE INDEX runs_one_nonterminal_per_task_idx
  ON runs(task_id)
  WHERE status IN ('queued', 'provisioning', 'running', 'waiting_approval', 'paused');
CREATE INDEX run_steps_run_sequence_idx
  ON run_steps(run_id, sequence);
CREATE INDEX run_checkpoints_run_created_idx
  ON run_checkpoints(run_id, created_at DESC);
CREATE INDEX run_events_workspace_run_sequence_idx
  ON run_events(workspace_id, run_id, sequence);
CREATE INDEX outbox_events_unpublished_idx
  ON outbox_events(created_at)
  WHERE published_at IS NULL;
