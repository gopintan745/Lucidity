CREATE TYPE outbox_delivery_status AS ENUM (
  'pending',
  'processing',
  'retry_pending',
  'dispatched',
  'dead_lettered'
);

ALTER TABLE outbox_events
  ADD CONSTRAINT outbox_events_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE outbox_deliveries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  outbox_event_id UUID NOT NULL,
  destination TEXT NOT NULL CHECK (length(destination) > 0),
  status outbox_delivery_status NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ(3),
  locked_at TIMESTAMPTZ(3),
  locked_by TEXT,
  lease_expires_at TIMESTAMPTZ(3),
  claim_generation INTEGER NOT NULL DEFAULT 1 CHECK (claim_generation > 0),
  last_error_code TEXT,
  last_error_message TEXT,
  dispatched_at TIMESTAMPTZ(3),
  dead_lettered_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, outbox_event_id)
    REFERENCES outbox_events(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id),
  UNIQUE (outbox_event_id, destination)
);

CREATE INDEX outbox_deliveries_eligible_idx
  ON outbox_deliveries(status, next_attempt_at, created_at);
CREATE INDEX outbox_deliveries_lease_recovery_idx
  ON outbox_deliveries(status, lease_expires_at);

CREATE TABLE outbox_dead_letters (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  delivery_id UUID NOT NULL,
  outbox_event_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (length(event_type) > 0),
  event_version INTEGER NOT NULL CHECK (event_version > 0),
  destination TEXT NOT NULL CHECK (length(destination) > 0),
  payload JSONB NOT NULL,
  failure_code TEXT NOT NULL CHECK (length(failure_code) > 0),
  failure_reason TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  failed_at TIMESTAMPTZ(3) NOT NULL,
  reprocessed_at TIMESTAMPTZ(3),
  resolution TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, delivery_id)
    REFERENCES outbox_deliveries(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, outbox_event_id, destination)
);

CREATE TABLE outbox_consumer_inbox (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  consumer_name TEXT NOT NULL CHECK (length(consumer_name) > 0),
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, event_id)
    REFERENCES outbox_events(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, consumer_name, event_id)
);

CREATE INDEX outbox_consumer_inbox_history_idx
  ON outbox_consumer_inbox(tenant_id, consumer_name, processed_at);
