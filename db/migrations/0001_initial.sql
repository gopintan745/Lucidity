CREATE EXTENSION IF NOT EXISTS vector;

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
  default_placement TEXT NOT NULL DEFAULT 'local'
    CHECK (default_placement IN ('local', 'cloud', 'hybrid')),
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
  placement TEXT NOT NULL CHECK (placement IN ('local', 'cloud', 'hybrid')),
  status TEXT NOT NULL DEFAULT 'queued',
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
  sequence INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  placement TEXT NOT NULL CHECK (placement IN ('local', 'cloud', 'hybrid')),
  agent_version TEXT NOT NULL,
  policy_snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ(3),
  ended_at TIMESTAMPTZ(3),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workspace_id, task_id)
    REFERENCES tasks(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (task_id, sequence),
  UNIQUE (tenant_id, workspace_id, id)
);

CREATE TABLE run_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  run_id UUID NOT NULL,
  sequence BIGINT NOT NULL,
  type TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES workspaces(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workspace_id, run_id)
    REFERENCES runs(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (run_id, sequence)
);

CREATE TABLE outbox_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  type TEXT NOT NULL,
  payload JSONB NOT NULL,
  published_at TIMESTAMPTZ(3),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE INDEX tasks_workspace_status_idx
  ON tasks(workspace_id, status, updated_at DESC);
CREATE INDEX runs_workspace_status_idx
  ON runs(workspace_id, status, created_at);
CREATE INDEX run_events_workspace_run_sequence_idx
  ON run_events(workspace_id, run_id, sequence);
