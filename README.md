# Personal Agent Runtime

Monorepo scaffold for the modular agent runtime described in [the system architecture](./docs/Agent-Runtime-System-Architecture.md).

## Layout

- `apps/api` — NestJS control-plane API
- `apps/worker` — cloud worker entrypoint
- `apps/web` — Next.js UI boundary
- `services/document-processor` — FastAPI extraction service
- `packages/contracts` — shared protocol and domain contracts
- `packages/runtime` — bounded agent runtime interfaces
- `packages/tool-registry` — versioned tool registry boundary
- `packages/policy` — policy and approval boundary
- `daemon` — local daemon boundary
- `db` — PostgreSQL schema and migrations
- `infra` — Docker Compose and service configuration

This is an initial filesystem scaffold. Implementations should preserve the boundaries and invariants in the architecture document.

## Contributor quick start

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the pinned toolchain, dependency installation, local Compose workflow, placeholder application commands, and quality checks.

For service health, configuration, port, reset, and quality-check failures, see [docs/Troubleshooting.md](./docs/Troubleshooting.md).
