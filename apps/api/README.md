# Control-plane API

NestJS application boundary for identity/workspaces, tasks, orchestration, policy, events, artifacts, workers, and REST/SSE endpoints.

The health routes are `GET /health` (liveness) and `GET /ready` (readiness).
Readiness probes PostgreSQL and the run-dispatch BullMQ queue in parallel, each
with a one-second timeout, and returns 503 with dependency states when either
probe fails. It does not expose connection details.

The current HTTP routes are `POST /v1/tasks`, `GET /v1/tasks/:taskId`,
`GET /v1/runs/:runId`, `POST /v1/runs/:runId/cancel`, and
`GET /v1/runs/:runId/events`. Task creation, detail, cancellation, and event
streaming routes use the M3 module adapters. Cancellation persists the run
transition and event; worker/runtime cancellation propagation remains separate
work. The event stream replays persisted PostgreSQL events in ascending
sequence order, resumes after a persisted event UUID supplied through
`Last-Event-ID` (preferred) or `after`, and drains replay in pages of at most
1,000 events before polling for new events. The default actor-context resolver
denies authenticated access until M15-02 provides authentication and workspace
authorization; callers must not provide trusted tenant or actor scope through
request headers.

The published HTTP contract is [openapi.json](./openapi/openapi.json).
Request/response examples are generated into `openapi/fixtures` from its
examples. Run `pnpm --filter @lucidity-runtime/api fixtures:generate` after
editing the schema; `pnpm --filter @lucidity-runtime/api fixtures:check` and the
API test command verify generated fixtures are current and exercise their
request/event shapes.

Run resume, approval decisions, artifact retrieval, and tool discovery remain
planned endpoints.
