# Bounded JSON Contracts and Payload Size Enforcement

**Status:** Proposed technical design  
**Audience:** Runtime, API, worker, tool, persistence, and security implementers  
**Applies to:** Hybrid local/cloud agent runtime  
**Configuration note:** All numeric limits in this document are initial configurable defaults. They require workload measurement and deployment-specific hard ceilings before production rollout.

## 1. Purpose and scope

This document defines one shared contract for JSON-shaped data crossing runtime boundaries. Its purpose is to keep values predictable, bounded, schema-valid, and safe to move between local and cloud processes. It covers API traffic, model and tool messages, events, worker envelopes, agent definitions, checkpoints, persistence, memory, and approval data.

The contract combines independent checks:

1. A transport/body limit rejects oversized input before application parsing.
2. A JSON-safe value check restricts the accepted data model.
3. Structural limits bound depth, strings, arrays, and object properties.
4. A byte limit bounds the exact representation used at the relevant boundary.
5. A domain schema validates meaning and allowed fields.

These checks do not replace authentication, authorization, policy evaluation, rate limiting, parser-specific resource limits, or storage quotas. They do not make arbitrary JavaScript objects safe to inspect. The preferred input to shared value validation is data produced by a bounded JSON parser, not arbitrary in-process objects.

## 2. Threat model and design principles

### Threats addressed

- Accidental or adversarial oversized requests, responses, tool results, events, and snapshots.
- Deeply nested or extremely broad values that consume CPU, stack, or memory.
- Values that serialize inconsistently across JavaScript processes or languages.
- Invalid schema versions, unexpected fields, or malformed values entering durable state.
- Untrusted tools, model output, workers, imports, and stored data attempting to bypass a boundary.
- Logs, metrics, or exception messages exposing private payload contents.
- Validation/serialization races caused by mutation between checks and use.

### Principles

- **Validate at every trust transition.** Internal code paths can become trust boundaries as plugins, workers, queues, and persistence evolve.
- **Use one shared policy package.** APIs, workers, and runtime components consume the same versioned limits and validators.
- **Layer limits.** Transport bytes, parsed structure, schema, serialized bytes, concurrency, and time are separate controls.
- **Prefer immutable normalized data.** Validate once, copy into a controlled representation, then schema-check and serialize that same representation.
- **Bound before allocation where possible.** Stream/count bytes while reading or encoding; do not construct an unbounded string merely to measure it.
- **Fail closed at side-effect and durable boundaries.** Invalid output is rejected before tool dispatch, event publication, checkpoint commit, or persistence.
- **Keep large content out of JSON envelopes.** Use authorized artifact references, pagination, or streams.

## 3. Payload category limits

Sizes below are decimal byte caps on the UTF-8 JSON representation for the named logical payload, unless the transport-specific note says otherwise. They are initial configurable defaults; deployments may lower or raise them within a separately configured system ceiling. A category must not raise its limit above the relevant hard ceiling.

| Category         | Initial default maximum | Typical enforcement point                             |
| ---------------- | ----------------------: | ----------------------------------------------------- |
| API request      |  256 KB (262,144 bytes) | HTTP body reader, then shared validation              |
| API response     |  512 KB (524,288 bytes) | Response encoder before headers/body are committed    |
| Tool input       |  128 KB (131,072 bytes) | Runtime dispatch and tool adapter boundary            |
| Tool output      |  256 KB (262,144 bytes) | Tool adapter return boundary before reuse/persistence |
| Runtime event    |    64 KB (65,536 bytes) | Event publisher and event-store write                 |
| Agent definition |    64 KB (65,536 bytes) | Publish/import and load-from-storage paths            |
| Memory record    |    32 KB (32,768 bytes) | Memory create/update and retrieval hydration          |
| Approval payload |    16 KB (16,384 bytes) | Approval creation, decision, and event boundaries     |

For categories without a dedicated row, apply the closest governing envelope limit and a domain-specific limit where necessary. For example, a worker message uses its protocol envelope cap and the nested payload cap; a checkpoint uses the configured checkpoint cap and generic structural rules. Nested component limits do not permit the containing envelope to exceed its own limit.

### 3.1 Generic structural defaults

These are initial configurable defaults for a generic bounded JSON value. Apply stricter domain-specific limits where appropriate.

| Constraint                    |             Initial default | Definition                                                               |
| ----------------------------- | --------------------------: | ------------------------------------------------------------------------ |
| Maximum nesting depth         |                          12 | Root value has depth 0; each array/object child adds 1                   |
| Maximum string size           | 32 KiB (32,768 UTF-8 bytes) | Per string value; keys should also have a smaller explicit policy limit  |
| Maximum array length          |              1,000 elements | Per array                                                                |
| Maximum object properties     |                    100 keys | Per object, counting own enumerable string-keyed data properties         |
| Maximum total serialized size |     256 KiB (262,144 bytes) | Generic default; category cap may be lower or higher within hard ceiling |

The 32 KiB string limit does not implicitly permit a 32 KiB object key. Define a separate `maxKeyBytes` (initial default 1 KiB) and reject keys that exceed it. Implementations must also cap aggregate node/property visits and validation time to bound pathological structures beyond these per-node limits.

## 4. JSON-safe value contract

### Accepted values

- `null`
- booleans
- strings within UTF-8 byte limits
- finite numbers (`Number.isFinite`); negative zero may normalize to JSON `0`
- dense arrays of accepted values, within the array limit
- plain records with own enumerable string-keyed data properties and accepted values

The canonical JSON model has no `undefined`, sparse-array holes, object identity, or special numeric values. The contract should explicitly define normalization or reject such cases; do not depend on incidental `JSON.stringify` behavior.

### Rejected values

- `undefined` at any position, functions, symbols, and `BigInt`
- `NaN`, positive or negative `Infinity`
- sparse arrays, array extra properties, accessors, symbol keys, and unexpected non-enumerable properties
- circular references and repeated object identity when the wire contract requires a tree (recommended default: reject any repeated identity to avoid alias ambiguity)
- `Date`, `Map`, `Set`, typed arrays, buffers, class instances, custom prototypes, and other non-plain objects unless an explicit adapter converts them to a documented JSON shape
- objects with `toJSON` methods or other custom serialization behavior
- values or keys exceeding structural/byte limits
- malformed UTF-16 surrogate sequences if the implementation's encoder replacement behavior could make byte accounting ambiguous; define a consistent reject-or-normalize rule

### Trust and object inspection

Parsed JSON yields ordinary data objects with no getters, methods, symbols, prototypes from the input, or cycles. Use a parser that enforces byte, depth, and token/node limits while parsing where feasible. Standard `JSON.parse` accepts a complete string and offers no built-in depth/node budget; the input byte cap still bounds the input allocation, but a hostile nested document can consume parser resources before post-parse depth validation.

For arbitrary JavaScript values, property access can execute code. Do not read properties normally while validating. Descriptor inspection can avoid invoking ordinary getters on normal objects, but `Proxy` traps can run during operations such as `getPrototypeOf`, `ownKeys`, and `getOwnPropertyDescriptor`; proxies can also change answers between operations. There is no general, reliable way for userland JavaScript to prove an object is not a Proxy. Therefore:

- Prefer parsed JSON or explicitly constructed trusted DTOs.
- Treat arbitrary plugin/tool objects as untrusted and normalize them inside a controlled adapter or isolate.
- Do not claim proxy safety from descriptor checks.
- Catch inspection failures and reject; never continue with partially inspected data.
- For hostile code, use process/worker isolation and resource quotas rather than relying on in-process validation.

## 5. UTF-8 byte-size semantics

“Bytes” must identify the representation and stage being counted. These are distinct quantities:

1. **Compressed wire bytes:** Bytes transferred on the network after content encoding (for example gzip). This concerns bandwidth and ingress infrastructure.
2. **Decompressed body bytes:** Bytes after HTTP content decoding. This is the important bound for request-body buffering and parser exposure.
3. **UTF-8 JSON bytes:** Bytes obtained by UTF-8 encoding the exact compact JSON text defined by the contract. This is the logical payload-size measure used by category limits.
4. **Storage bytes:** Bytes in a database encoding, binary object, or transport frame; these may differ from JSON bytes.

For incoming JSON, enforce a decompressed body-byte cap while streaming the body before buffering it completely. If compression is accepted, separately cap compressed bytes, decompressed bytes, expansion ratio, and decompression time. A declared `Content-Length` is only an early hint: enforce counting for chunked or missing-length bodies too. Reject unsupported or malformed content encodings.

For outbound values, define the canonical representation used for size accounting. A practical initial choice is compact JSON serialization with UTF-8 encoding and no pretty-print whitespace. JSON escaping means byte counts are not the sum of source string lengths. For example, quotes and control characters expand when escaped. The UTF-8 byte count must be measured on the encoded JSON representation.

Avoid constructing a huge serialized string and then encoding it just to check size. Use a bounded encoder that emits UTF-8 chunks and stops as soon as the byte budget is exceeded, or write directly to a bounded sink. If a downstream API requires a complete string/body, ensure the limit is checked before allocating that final representation, and use the already validated immutable snapshot. Standard `JSON.stringify` plus `TextEncoder` is suitable only for already bounded, trusted data and remains a simple reference—not a production-ready defense for arbitrary large or hostile values.

## 6. Shared TypeScript contracts

Keep shared policy and boundary functions in a runtime-neutral contracts package. Example layout:

```text
packages/contracts/src/json/
  limits.ts
  errors.ts
  parse-bounded.ts
  normalize-bounded.ts
  encode-bounded.ts
  schemas/
  index.ts
```

Limits should be centrally defined, validated at startup, versioned, and immutable once a request/run begins. Environment configuration may lower/raise documented defaults but must be checked against deployment hard ceilings. Tools or agent definitions cannot self-grant larger limits.

```typescript
export interface JsonLimits {
  readonly maxDepth: number;
  readonly maxStringBytes: number;
  readonly maxKeyBytes: number;
  readonly maxArrayLength: number;
  readonly maxObjectKeys: number;
  readonly maxNodes: number;
  readonly maxTotalBytes: number;
}

export const DEFAULT_JSON_LIMITS: JsonLimits = Object.freeze({
  maxDepth: 12,
  maxStringBytes: 32 * 1024,
  maxKeyBytes: 1024,
  maxArrayLength: 1_000,
  maxObjectKeys: 100,
  maxNodes: 20_000,
  maxTotalBytes: 256 * 1024,
});

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
```

The `JsonValue` type is a compile-time convenience, not runtime validation. `unknown` must be used at untrusted boundaries.

### 6.1 Normalize once, then validate and use the same value

The safer flow is: parse bounded bytes → produce a controlled JSON tree → validate structural constraints → validate schema → freeze or otherwise make immutable → encode/persist/use that exact tree. Do not validate a mutable object and then serialize it later after another component could have changed it.

Illustrative interface (implement with bounded parser/encoder support appropriate to the deployed runtime):

```typescript
export interface BoundedJsonCodec {
  parse(input: AsyncIterable<Uint8Array>, limits: JsonLimits): Promise<JsonValue>;
  normalize(value: unknown, limits: JsonLimits): JsonValue;
  encode(value: JsonValue, limits: JsonLimits): AsyncIterable<Uint8Array>;
}
```

Reference validation rules for ordinary data descriptors may look like this, but should run only on controlled parsed data. This snippet is not proxy-safe and is not a complete production codec:

```typescript
function assertFiniteJsonNumber(value: number): void {
  if (!Number.isFinite(value)) throw new ContractError('JSON_INVALID_NUMBER');
}

function assertJsonString(value: string, maxBytes: number): void {
  // For already bounded strings. A streaming encoder is preferable for large inputs.
  if (new TextEncoder().encode(value).byteLength > maxBytes) {
    throw new ContractError('JSON_STRING_TOO_LARGE');
  }
}
```

A production normalizer must explicitly handle descriptor inspection errors, repeated references/cycles, array density, own keys, object prototypes, key bounds, node budgets, depth, and string encoding policy. It must not call arbitrary `toJSON`, getters, or user-provided replacers. Use an iterative traversal if recursive call depth could itself become a risk. Make a defensive copy so later mutation of the source cannot create a validation/serialization TOCTOU gap.

### 6.2 Bounded parsing and serialization

**Parsing:** Count decompressed bytes as chunks arrive and abort above the cap. Prefer a parser with documented maximum depth/tokens/nodes or a streaming parser that can enforce these before building the full tree. If using `JSON.parse`, first cap bytes, then parse in a controlled worker/process where appropriate, and perform structural checks immediately; document the residual parser-resource limitation. Parse errors must not include the body or offending content.

**Serialization:** Encode a frozen `JsonValue` using a bounded writer that counts emitted UTF-8 bytes and aborts before exceeding the cap. The writer should use the exact canonical escaping and number format expected by consumers. If serialization cannot be streamed, enforce all individual and aggregate bounds before serialization and retain a conservative margin; this reduces risk but is weaker than bounded output encoding. Verify that no custom serialization hooks are possible because the input is a normalized JSON tree.

## 7. Schema validation

Structural JSON validity and byte bounds do not validate domain meaning. Apply a versioned Zod or JSON Schema contract after bounded parsing/normalization and before side effects. Schemas should specify:

- exact or intentionally extensible fields (`additionalProperties: false` by default for control-plane envelopes)
- string formats and length limits where useful
- enum/version constraints
- array item schemas and bounds
- required fields, nullable semantics, and discriminated unions
- schema version and migration policy

Zod example:

```typescript
const ToolEnvelope = z
  .object({
    schemaVersion: z.literal(1),
    toolId: z.string().min(1).max(128),
    input: z.record(z.string(), z.unknown()),
  })
  .strict();

const parsed = ToolEnvelope.safeParse(boundedValue);
if (!parsed.success) throw mapSchemaError(parsed.error);
```

The schema library is an additional check, not a replacement for pre-parse byte counting or structural limits. Avoid building enormous detailed validation-error arrays; cap the number of reported issues and redact values from error output.

## 8. Enforcement by boundary

| Boundary               | Required enforcement                                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| API ingress            | Compressed/decompressed body caps; content-type/encoding checks; bounded JSON parse; structural + endpoint schema validation; auth/rate limits |
| API egress             | Validate response DTO; bounded UTF-8 encoder before committing response; omit or reference large content                                       |
| Model request/response | Bound prompt/request envelopes and provider output; provider token limits are separate; validate structured output before runtime use          |
| Tool dispatch          | Validate tool ID/version and input schema; category byte cap before call; authorization and approval checks remain separate                    |
| Tool result            | Bound/normalize returned value immediately; reject invalid output before another model step or persistence                                     |
| Runtime event          | Validate event schema/version and event-size cap before publish and again at durable consumer boundary                                         |
| Worker queue/protocol  | Bound message frame and envelope; validate identity, protocol version, lease/fencing token, and nested data limits                             |
| Agent definition       | Validate at publish, import, load, and version migration; enforce immutable published version and 64 KB default                                |
| Persistence/checkpoint | Serialize bounded immutable snapshot before transaction; verify on read/hydration; do not trust historical rows blindly                        |
| Memory                 | Apply 32 KB record cap, schema, sensitivity/provenance rules; bound retrieval result count and aggregate response bytes                        |
| Approval               | Bind compact bounded action digest/summary; keep arbitrary document/tool data referenced, not embedded                                         |

Enforce close to both ends of queues and persistence. Producer-only validation is insufficient because older versions, manual writes, migrations, or corrupted data can exist. A consumer that rejects invalid stored data should quarantine/report it without leaking its contents.

### 8.1 NestJS / Express transport example

For Express-backed NestJS, configure body parsing before controllers and account for deployed adapter/version behavior. Example only:

```typescript
const app = await NestFactory.create(AppModule, { bodyParser: false });
app.use(express.json({ limit: '256kb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
```

This parser limit is a transport/body buffering protection; it is not the UTF-8 canonical serialized JSON limit and may be configured in different units/semantics by the library. Confirm whether compressed bodies are inflated before the limit is enforced in the actual deployed stack. Add an outer streaming byte counter or gateway limit where necessary, and separately bound decompression. For Fastify or another Nest adapter, use that adapter's supported body-limit mechanism. Map parser/body-limit failures to a stable error response without returning parser internals or request content.

## 9. Large content and references

Do not place documents, source files, images, archives, model transcripts, or large tool output inline in routine envelopes. Store content as an artifact and send an authorized, scoped reference containing only needed metadata:

```json
{
  "artifactId": "art_opaque",
  "mediaType": "application/pdf",
  "sizeBytes": 5242880,
  "sha256": "…",
  "access": "runtime-artifact-api"
}
```

References must be tenant/workspace/run scoped and authorized at fetch time. Avoid exposing permanent object-store keys or unrestricted URLs in logs, events, model prompts, or approval payloads. For large lists/results, use pagination with bounded page size and aggregate bytes. For incremental content, use streaming with per-frame and total-stream budgets, backpressure, cancellation, and deadlines. A reference does not remove the need to enforce limits on the referenced object and its processing pipeline.

## 10. Error taxonomy and HTTP mapping

Use stable machine-readable codes. Error responses should contain a request/correlation ID, safe title, retryability, and optional field path (sanitized); never include the raw payload or secret values.

| Error code family              | Meaning                                                             |                              Typical HTTP mapping |
| ------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------: |
| `PAYLOAD_TOO_LARGE`            | Body or logical JSON bytes exceed configured category cap           |                                               413 |
| `JSON_MALFORMED`               | Invalid JSON syntax or invalid encoding                             |                                               400 |
| `JSON_UNSAFE_VALUE`            | Unsupported type, accessors, cycle, sparse array, non-finite number | 400 for ingress; 422 for generated/internal value |
| `JSON_LIMIT_EXCEEDED`          | Depth, string, array, key, node, or aggregate structural limit      |                  413 (or 422 for generated value) |
| `SCHEMA_INVALID`               | Parsed value fails endpoint/domain schema                           |                                               422 |
| `SCHEMA_VERSION_UNSUPPORTED`   | Contract version not supported                                      |               400 or 409 depending on negotiation |
| `CONTENT_ENCODING_UNSUPPORTED` | Unsupported or malformed encoding                                   |                                               415 |
| `INTERNAL_CONTRACT_VIOLATION`  | Trusted internal component emitted invalid data                     |           500; alert and quarantine as applicable |

Use RFC 9457-style problem details or the existing API error envelope. The HTTP status is a transport concern; internal event/tool/worker errors should preserve stable codes without pretending to be HTTP errors. Do not retry deterministic contract violations automatically.

## 11. Logging, metrics, and tracing

Log decisions, not payloads. Safe attributes may include request ID, boundary name, category, configured cap, observed byte count, error code, schema version, worker/tool identifier where permitted, and a low-cardinality outcome. Avoid raw values, raw JSON, full validation issues containing values, storage keys, and unredacted exception text.

Recommended metrics:

- accepted/rejected payload count by boundary/category/error code
- payload byte-size histogram by category (with bounded labels)
- parser/validation/serialization duration and timeout count
- compression ratio and decompressed bytes where compression is enabled
- schema version counts and unknown-version rejects
- object-reference count and paginated/streamed byte totals

Never use user IDs, artifact IDs, arbitrary error messages, or schema field values as metric labels. Apply retention and access controls to traces; tracing systems are another persistence boundary.

## 12. Testing matrix

Tests should cover shared codec behavior and each integration boundary. Test exact cap and cap-plus-one for both raw/decompressed body bytes and canonical UTF-8 JSON bytes.

| Case                                                                      | Expected behavior                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Empty, null, boolean, finite number, ordinary strings/objects             | Accept if schema and limits permit                                                    |
| Exact total byte limit / one byte above                                   | Accept exact; reject above without unbounded allocation                               |
| ASCII vs multibyte Unicode (emoji, combining marks, CJK)                  | Count actual UTF-8 serialized bytes, not UTF-16 code units or characters              |
| Escaped quotes, backslashes, control chars                                | Count encoded JSON representation including escape expansion                          |
| Malformed JSON, invalid UTF-8/encoding                                    | Reject before runtime; safe error only                                                |
| Depth 12 and depth 13                                                     | Accept/reject according to root-depth convention                                      |
| String/key exact limit and one byte above                                 | Correct UTF-8 limit behavior                                                          |
| Array 1,000/1,001 and object 100/101 keys                                 | Correct boundary behavior                                                             |
| Too many total nodes/properties                                           | Reject within bounded CPU/time budget                                                 |
| Circular and repeated references                                          | Reject consistently                                                                   |
| Getter/accessor that throws or mutates                                    | Never execute for parsed JSON; arbitrary input path rejects safely where determinable |
| Proxy traps throwing or changing descriptors                              | Reject on inspection error; document that hostile proxies require isolation           |
| `NaN`, `Infinity`, `-Infinity`, `BigInt`, `undefined`, symbols, functions | Reject; no silent coercion                                                            |
| Sparse arrays, extra array props, `toJSON`, class instances, Date/Map/Set | Reject or require explicit adapter                                                    |
| Mutation between validation and serialization                             | Impossible through immutable normalized snapshot or detected before use               |
| Gzip/brotli expansion, chunked body, missing Content-Length               | Decompressed and streaming limits still apply                                         |
| Oversized API response/tool output/event/checkpoint                       | Rejected before publication/commit; no partial success                                |
| Schema extra field, bad version, invalid discriminated union              | Stable schema/version error                                                           |
| Error/log inspection                                                      | No payload contents, secrets, or high-cardinality metric labels                       |

Fuzz the parser/normalizer/encoder with bounded generated inputs. Performance tests should confirm work is proportional to accepted input size and that early rejection stops counting/encoding promptly. Do not assert safety only from unit tests; verify the deployed HTTP adapter and compression configuration.

## 13. Implementation task breakdown

Each task is scoped to one reviewable change. Shared package paths are illustrative; align them to the repository layout.

| ID       | Task                                                               | Acceptance criteria                                                                                                                                                                |
| -------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON-001 | Define versioned limit configuration and hard ceilings             | All category and structural defaults are centralized, immutable per run, validated at startup, and cannot be raised above deployment ceilings.                                     |
| JSON-002 | Define JSON-safe data model and error taxonomy                     | Types and stable error codes cover malformed, unsafe, structural, byte, schema, and internal contract failures; no payload values appear in errors.                                |
| JSON-003 | Implement bounded inbound byte reader                              | Counts decompressed bytes incrementally, handles chunked/missing length, aborts above cap, and separates compressed/decompressed accounting.                                       |
| JSON-004 | Implement bounded parse and structural validator                   | Enforces depth, strings, keys, arrays, object keys, nodes, and safe value rules; documents parser resource limitations and proxy boundary.                                         |
| JSON-005 | Implement normalization and immutable snapshot                     | Produces a controlled JSON tree, rejects unsupported descriptors/identity/array forms, avoids getters/custom serialization hooks, and closes validation/serialization TOCTOU gaps. |
| JSON-006 | Implement bounded UTF-8 encoder                                    | Counts exact compact JSON UTF-8 output incrementally and stops above limit without first allocating an unbounded serialized string.                                                |
| JSON-007 | Integrate Zod/JSON Schema validation                               | Versioned schemas run after bounded parse and before side effects; issue count and error output are capped/redacted.                                                               |
| JSON-008 | Add API ingress and egress enforcement                             | Deployed Nest adapter rejects oversized bodies and responses; compression behavior is verified and failures map to stable codes.                                                   |
| JSON-009 | Enforce model, tool, event, and worker boundaries                  | Inputs/outputs/messages use category limits and schemas at producer and consumer sides; invalid values cannot progress to next step.                                               |
| JSON-010 | Enforce definition, persistence, checkpoint, and memory boundaries | Writes are pre-validated/pre-encoded; reads revalidate legacy/stored data; invalid records are safely quarantined or rejected.                                                     |
| JSON-011 | Add artifact references and bounded pagination/streaming           | Large content uses authorized references or streams with per-page/frame and aggregate budgets, backpressure, and cancellation.                                                     |
| JSON-012 | Add test, observability, and rollout gates                         | Boundary/fuzz/integration tests cover the matrix; metrics/logging are content-safe; compatibility and rollback plan is documented.                                                 |

Recommended order: JSON-001–006 establish the codec; JSON-007–008 establish API behavior; JSON-009–011 integrate runtime boundaries; JSON-012 adds cross-boundary verification and rollout gates. Small task PRs should record the changed boundary and tests/verification performed.

## 14. Rollout and compatibility strategy

1. Inventory current payloads and observe size distributions using content-free metrics. Do not log sample bodies.
2. Introduce shared policy in report-only mode for internal producers where data is already trusted; continue hard transport caps at ingress.
3. Validate existing persisted records and agent definitions; identify migration or quarantine needs before enforcing reads.
4. Add producer-side normalization/encoding and consumer-side checks, with versioned schemas and explicit compatibility tests across local/cloud runtime versions.
5. Enforce the limits at one boundary at a time. Track rejects by category and stable code; tune defaults based on measured legitimate workloads while retaining deployment hard ceilings.
6. Roll out worker protocol compatibility so older workers fail with a clear unsupported-version response rather than silently skipping validation.
7. Keep rollback bounded: a rollback may relax a newly introduced configurable default only within the hard ceiling; it must not disable basic transport caps or safe parsing.

For stored formats, use additive schema evolution and migrations. If changing canonical serialization changes byte sizes or digests, version the representation and preserve the prior version long enough for reads/migration. Approval action digests must use a canonical, versioned encoding so semantically different actions cannot collide through ambiguous serialization.

## 15. Security considerations and caveats

- Body limits do not constrain CPU consumed by decompression, parsing, schema validation, or user-defined code; enforce timeouts, expansion limits, node limits, concurrency controls, and isolation.
- Application parser limits do not replace reverse-proxy, load-balancer, framework, queue, database, and object-store limits.
- `Content-Length` can be absent or false. Count actual bytes.
- Compressed-byte caps alone are insufficient. Enforce decompressed size and a decompression ratio/time budget.
- UTF-8 JSON byte count is not HTTP wire size, database storage size, token count, or character count.
- A post-parse depth check can be too late for an unbounded parser. Bound input first and prefer a parser with parse-time resource controls.
- Descriptor checks avoid ordinary getter invocation on ordinary objects but cannot make arbitrary proxies safe. Do not run hostile plugin objects in a privileged process.
- Frozen objects are not a universal defense against proxies or mutable nested values unless the complete controlled copy is frozen/owned and no external references remain.
- Schema validation cannot replace authorization, policy, output encoding, HTML safety, path validation, or artifact access control.
- Model/provider token limits and tool execution budgets are separate from JSON byte limits.
- Limits are operational defaults, not universal recommendations. Tune against real workloads and test the exact production transport/parser stack.
- The reference snippets are illustrative. They must not be copied as a complete production security implementation without the bounded parser/encoder, integration tests, and runtime-specific review described here.

## Appendix A. Boundary flow

```mermaid
flowchart TD
  A[Incoming bytes] --> B[Count compressed and decompressed bytes]
  B --> C[Bounded JSON parser]
  C --> D[Normalize controlled JSON tree]
  D --> E[Structural limits]
  E --> F[Versioned domain schema]
  F --> G[Authorization and policy]
  G --> H[Runtime, tool, event, or persistence boundary]
  H --> I[Bounded UTF-8 encoder]
  I --> J[Commit or transmit]
  K[Large content] --> L[Authorized artifact reference / pagination / stream]
  L --> G
```

## Appendix B. Example compact contract envelope

```typescript
export interface ContractEnvelope<T extends JsonValue> {
  schemaVersion: number;
  requestId: string;
  createdAt: string;
  payload: T;
}
```

The envelope itself is subject to a category byte cap and structural limits. Domain schemas should constrain `schemaVersion`, timestamp format, identifier length, and payload shape. Large payloads are represented by scoped references rather than relaxing the envelope limit.
