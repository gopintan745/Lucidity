# Control-plane API

NestJS application boundary for identity/workspaces, tasks, orchestration, policy, events, artifacts, workers, and REST/SSE endpoints.

The current HTTP routes are `POST /v1/tasks`, `GET /v1/tasks/:taskId`, and
`GET /v1/runs/:runId`. Task creation and detail routes use the M3 module
adapters. The default actor-context resolver denies authenticated access until
M15-02 provides authentication and workspace authorization; callers must not
provide trusted tenant or actor scope through request headers.

Task cancellation, run resume, event streaming, approval decisions, artifact
retrieval, and tool discovery remain planned endpoints.
