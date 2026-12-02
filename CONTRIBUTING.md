# Contributing

This repository uses a pnpm workspace and targets Node.js `22.14.0`.

## Prerequisites

- Node.js `22.14.0` (see [.nvmrc](./.nvmrc))
- pnpm `9.15.0` (pinned in [package.json](./package.json))
- Docker Desktop or Docker Engine with the Compose plugin

On a machine with Node.js installed, enable the pinned pnpm version with Corepack:

```sh
corepack enable
corepack install --global pnpm@9.15.0
```

Verify the toolchain before installing dependencies:

```sh
node --version
pnpm --version
docker compose version
```

## First-time setup

From the repository root:

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
```

On PowerShell, use this instead of `cp`:

```powershell
Copy-Item .env.example .env.local
```

The values in `.env.example` are local development placeholders only. Do not put real credentials in `.env.local` or commit it.

## Start local services

Start PostgreSQL with pgvector, Redis, and Garage:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml up -d
docker compose --env-file .env.local -f infra/docker-compose.yml ps
```

All three services should report `healthy` before application work begins. Follow service logs with:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml logs -f postgres redis garage
```

Stop services while preserving their named volumes:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml down
```

To deliberately discard local database, cache, and object-store data, use `down -v`. This is destructive and should only be used for a local reset.

## Run quality checks

Run the same baseline used by CI:

```sh
pnpm format:check
pnpm lint
pnpm typecheck
```

Or run all checks together:

```sh
pnpm check
```

Apply formatting before committing:

```sh
pnpm format
```

## Run the placeholder applications

Build the API and start it with the local environment file:

```sh
pnpm --filter @lucidity-runtime/api build
node --env-file=.env.local apps/api/dist/main.js
```

The API health endpoint is available at `http://localhost:3000/health`.

The web and worker packages are filesystem placeholders at M0. They can be built with:

```sh
pnpm --filter @lucidity-runtime/web build
pnpm --filter @lucidity-runtime/worker build
```

## Change workflow

1. Create a focused branch.
2. Update the relevant package or documentation.
3. Run `pnpm check`.
4. If infrastructure changed, run `docker compose --env-file .env.local -f infra/docker-compose.yml config` and verify service health.
5. Keep secrets, local volumes, generated output, and dependency directories out of commits.

See [docs/Troubleshooting.md](./docs/Troubleshooting.md) when setup or health checks fail.
