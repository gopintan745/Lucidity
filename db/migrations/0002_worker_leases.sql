ALTER TABLE runs
  ADD COLUMN lease_request_id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN dispatch_generation INTEGER NOT NULL DEFAULT 1
    CHECK (dispatch_generation > 0),
  ADD COLUMN fencing_token BIGINT NOT NULL DEFAULT 0
    CHECK (fencing_token >= 0);

CREATE TABLE worker_leases (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  workspace_id UUID NOT NULL,
  run_id UUID NOT NULL,
  worker_id UUID NOT NULL,
  lease_request_id UUID NOT NULL UNIQUE,
  dispatch_generation INTEGER NOT NULL CHECK (dispatch_generation > 0),
  fencing_token BIGINT NOT NULL CHECK (fencing_token > 0),
  expires_at TIMESTAMPTZ(3) NOT NULL,
  released_at TIMESTAMPTZ(3),
  last_renewed_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, workspace_id, run_id)
    REFERENCES runs(tenant_id, workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, workspace_id, run_id, fencing_token)
);

CREATE UNIQUE INDEX worker_leases_one_unreleased_per_run_idx
  ON worker_leases(run_id)
  WHERE released_at IS NULL;

CREATE INDEX worker_leases_worker_expiry_idx
  ON worker_leases(worker_id, expires_at);
