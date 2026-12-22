# Control-plane API

NestJS application boundary for identity/workspaces, tasks, orchestration, policy, events, artifacts, workers, and REST/SSE endpoints.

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

Run resume, approval decisions, artifact retrieval, and tool discovery remain
planned endpoints.
