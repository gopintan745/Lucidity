# Cloud worker

Consumes run-dispatch messages from BullMQ and claims a PostgreSQL lease with a monotonically increasing fencing token before invoking a runtime handler. The consumer renews the lease while the handler runs, passes an abort signal if renewal fails, and releases the lease after successful completion. The handler is injected through `WORKER_HANDLER_MODULE`, which must export `handleRunDispatch(message, lease, signal)`; startup fails rather than reporting success when no handler is configured.

Set `DATABASE_URL`, `REDIS_URL`, and `WORKER_HANDLER_MODULE` to start the worker. `WORKER_ID` is optional and defaults to a generated UUID. `WORKER_LEASE_DURATION_MS` and `WORKER_CONCURRENCY` default to `60000` and `1`.

Workers must not mount the host or receive full context in queue messages. Handlers must apply the supplied fencing token to durable writes and make external side effects idempotent. The current consumer provides durable claim/fencing and stable dispatch IDs; missing-job reconciliation after Redis loss remains a separate concern.
