# Project Filesystem Architecture

## Lucidity Agentic Runtime

**Status:** Proposed SAD supplement  
**Date:** 2026-11-29

## Purpose and scope

This design covers user project files (code, research inputs, generated outputs, and per-run working copies), not the runtime's own source repository. A project filesystem must provide agents with useful file operations while keeping host files, credentials, and other runs inaccessible.

## Decisions and assumptions

- Each project has an explicit storage mode: local, cloud, or hybrid.
- Agents see stable logical paths, never unrestricted host paths or storage object keys.
- Runs operate on isolated snapshots/worktrees. Writes are staged, attributed to a run, and reviewed before promotion to the canonical project.
- Local content is not silently copied to cloud. Model-provider egress is evaluated separately from worker location.
- PostgreSQL stores metadata, versions, checksums, and references; object storage stores durable large content; worker disks are ephemeral.
- Docker is the MVP isolation layer. Do not expose host Docker sockets or broad host mounts to agent processes.

## Logical mount layout

```text
/project/workspace  # selected snapshot or checkout
/project/inputs     # explicitly staged, read-only task inputs
/project/outputs    # run-produced deliverables
/project/tmp         # disposable scratch space
/home                # isolated empty worker home
```

The worker maps these paths to an approved local mount, brokered daemon API, or ephemeral cloud volume. Credentials and host home directories are never mounted.

## Storage model

| Content        | Canonical storage                          | Run access                                   |
| -------------- | ------------------------------------------ | -------------------------------------------- |
| Local checkout | User-selected root known to paired daemon  | Scoped sandbox mount or filesystem broker    |
| Cloud project  | Object storage plus project metadata       | Snapshot copied to ephemeral worker volume   |
| Working copy   | Disposable worktree/volume                 | Read/write for one run only                  |
| Inputs         | Project store or explicitly staged objects | Read-only by default                         |
| Outputs        | Object storage or local artifact area      | Write under `/project/outputs`               |
| Scratch        | Worker-local disk                          | Deleted when lease ends                      |
| Secrets        | Secret store/vault                         | Injected just in time to authorized adapters |

Store file metadata, ownership, version/checksum, size, media type, and object reference in Postgres. Keep bulk content outside relational rows. Use checksums and immutable artifact versions.

## Filesystem interface and policy

Expose narrow typed operations: `list`, `read`, `search`, `write`, `mkdir`, `move`, `delete`, `stat`, and `diff`. Every request carries workspace, project, task, run, operation, and policy identifiers. Capabilities are operation- and path-scoped, for example `workspace.read`, `workspace.write`, `outputs.write`, and `workspace.delete`.

Default policy: read only the selected workspace and staged inputs; write only the run working copy and outputs; deny access outside the project; deny deletion of canonical files; require explicit promotion to alter the base project. Bound file size, depth, count, bytes transferred, operation rate, and execution time.

Treat paths and archives as untrusted. Normalize separators and Unicode; reject absolute paths and traversal; resolve symlinks beneath the allowed root; prevent links escaping the root and defend against race conditions. Validate archive entries, MIME type, decompression ratio, and parser limits.

## Run lifecycle

1. **Authorize:** resolve project, placement, policy version, path prefixes, and capabilities.
2. **Prepare:** create isolated snapshot/worktree; mount inputs read-only.
3. **Execute:** route filesystem calls through the restricted adapter; journal operations and checksums.
4. **Review:** create a diff and artifact manifest tied to the run.
5. **Promote:** apply changes only after explicit user action and optimistic base-version check. Coding changes should use a branch, worktree, or patch.
6. **Clean up:** revoke lease and credentials, delete scratch volume, retain only configured artifacts/checkpoints.

Never share a mutable working directory between concurrent runs. Separate their copies and use version checks or branch merge at promotion.

## Local, cloud, and hybrid execution

**Local:** daemon stores the mapping from project ID to user-approved folder and initiates outbound authenticated connections. It mounts only that root into the sandbox. If disconnected, pause safely; never reroute local data to cloud without explicit consent.

**Cloud:** stage only required files under short-lived scoped references. Workers copy them to ephemeral volumes with default-deny egress. Upload approved outputs and manifests, verify checksums, and delete the volume. Never bake project content or secrets into images.

**Hybrid:** each transfer is explicit and auditable (source/destination, paths or object IDs, bytes, policy decision, run ID). Local and cloud steps use separate copies; exchange patches/artifacts rather than a shared live mount. Tell the user which content leaves the device before staging.

## Metadata and audit

Add these records (or equivalent fields):

- `project_filesystems`: project, storage mode/backend, root reference, policy version.
- `file_versions`: logical path, checksum, size, media type, object reference, timestamp, source run.
- `run_filesystem_mounts`: run, logical mount, snapshot/version, access mode, allowed prefixes.
- `filesystem_operations`: run, operation, logical path, byte count, outcome, policy decision, timestamp.
- `artifact_manifests`: run, artifact, output path, checksum, size, media type, provenance.

Audit metadata and hashes by default, not full content. Apply workspace filters, retention, and redaction; never log secrets.

## Failure and concurrency behavior

| Condition           | Handling                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Worker/daemon lost  | Expire lease; quarantine/discard uncommitted copy; resume only from consistent checkpoint |
| Storage unavailable | Fail closed for writes; preserve last durable version                                     |
| Version conflict    | Report conflict; require rebase or a new working copy                                     |
| Partial upload      | Use temporary object key; publish manifest after checksum verification                    |
| Quota exceeded      | Stop writes cleanly and report; never evict unrelated files                               |
| Cancellation        | Stop subprocesses, flush approved artifacts, revoke lease, remove scratch                 |

## Security and retention

Run non-root with CPU, memory, disk, process-count, and wall-time limits. Separate read, write, delete, execute, network, and promote capabilities. Do not mount SSH agents, credential files, host home, or Docker socket. Treat source files as untrusted parser/code input. Encrypt durable storage and backups; define deletion/retention across snapshots, embeddings, extracted text, artifacts, and logs.

## MVP and later evolution

**MVP:** one allowlisted local root; cloud snapshot staging; isolated Docker working copy per run; list/read/write/search/diff tools; run-scoped outputs; explicit promotion; audit metadata; quotas and cleanup.

**Later:** multiple roots, resumable large transfers, content-addressed deduplication, richer synchronization, DLP, immutable snapshot optimization, and microVM isolation before broader hostile-code use.

## Acceptance criteria

1. Path tricks and symlinks cannot expose sibling folders, host home, or credentials.
2. Concurrent runs cannot see each other's unpromoted writes.
3. Local-only work never stages files to cloud and pauses when the daemon disappears.
4. Cloud worker volumes are removed after completion/expiry.
5. Every write is attributable and produces a reviewable diff/manifest.
6. Canonical files change only after explicit promotion and version validation.
7. Resource limits fail safely and visibly; audit events contain no secrets or unnecessary file contents.
