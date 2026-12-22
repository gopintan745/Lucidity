# Troubleshooting

Use this sequence when diagnosing a local development problem:

1. Confirm the pinned toolchain.
2. Confirm Compose configuration and service health.
3. Inspect service logs.
4. Start the application and inspect its configuration error.

## Toolchain problems

Check the required versions:

```sh
node --version
pnpm --version
docker compose version
```

The expected versions are Node.js `22.14.0` and pnpm `9.15.0`. If pnpm is missing or the version is different, run:

```sh
corepack enable
corepack install --global pnpm@9.15.0
```

If installation fails with a lockfile error, run `pnpm install --frozen-lockfile` from the repository root. Do not update the lockfile as part of an unrelated change.

## Compose configuration and health

Validate the resolved Compose file before starting containers:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml config
```

Inspect health state:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml ps
```

Inspect logs for a service that is not healthy:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml logs postgres
docker compose --env-file .env.local -f infra/docker-compose.yml logs redis
docker compose --env-file .env.local -f infra/docker-compose.yml logs garage
```

Do not start the API until PostgreSQL, Redis, and Garage report `healthy`. The Compose checks gate local startup; once the API is running, `GET /health` reports process liveness and `GET /ready` probes PostgreSQL and the BullMQ run-dispatch queue.

## Port collisions

The default local ports are:

| Service         | Port |
| --------------- | ---: |
| PostgreSQL      | 5432 |
| Redis           | 6379 |
| Garage S3 API   | 3900 |
| Garage admin    | 3903 |
| API placeholder | 3000 |

If a port is already in use, stop the conflicting process or change the local Compose/application configuration consistently. Check Windows listeners with `Get-NetTCPConnection -LocalPort 5432` or the equivalent command for the affected port.

## API configuration errors

The API validates configuration at startup. A message such as:

```text
Configuration error: missing required environment variables: DATABASE_URL, REDIS_URL
```

means the process was started without the local environment. Create `.env.local` from `.env.example` and start the built API with Node's environment-file option:

```sh
node --env-file=.env.local apps/api/dist/main.js
```

The validator also rejects malformed database, Redis, or object-store URLs and invalid `API_PORT` values. It never prints secret values.

## Reset local infrastructure

A normal stop preserves data:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml down
```

For a clean local reset, remove the Compose volumes as well:

```sh
docker compose --env-file .env.local -f infra/docker-compose.yml down -v
docker compose --env-file .env.local -f infra/docker-compose.yml up -d
```

`down -v` permanently removes the local PostgreSQL and Garage data volumes. Never use it for a shared or production environment.

## Quality check failures

Run each check independently to isolate the failure:

```sh
pnpm format:check
pnpm lint
pnpm typecheck
```

If formatting fails, run `pnpm format`. If TypeScript reports missing Node declarations, reinstall dependencies with `pnpm install --frozen-lockfile` and confirm that the root and package manifests contain the pinned `@types/node` dependency.

If TypeScript reports that `@prisma/client` has no exported Prisma models or types, regenerate the client from the API schema:

```sh
pnpm --filter @lucidity-runtime/api db:generate
pnpm typecheck
```

The root `pnpm typecheck` command runs Prisma generation before TypeScript so CI checks use types generated from `apps/api/prisma/schema.prisma`.
