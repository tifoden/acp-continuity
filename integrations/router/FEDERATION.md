# Delegation across services

Choose the smallest connection that meets the user's policy. A trusted, single-purpose tool can be called directly. An ACP peer can make a fresh, caller-bound offer before seeing the input. An inbox lets another agent use its own connectors when it has an authorized trigger or schedule. All three depend on grants configured by the host.

## One request, separate disclosures

Set `ACP_PARALLEL=1` on an owner-paired router to enable `acp_parallel_reads`. The home lists tools first. Select advertised read tools and provide a separate subject for each. For example, a home can send this MCP request if both tools are listed.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "acp_parallel_reads",
    "arguments": {
      "steps": [
        {"tool":"acp_repository_topics","subject":"a2aproject/A2A"},
        {"tool":"acp_code_git_repo_info","subject":"tifoden/acp-continuity"}
      ]
    }
  }
}
```

The host interprets the user's intent. Omit provider unless explicitly named. The router checks tool availability, identity pins and subject patterns before dispatching two to sixteen branches. A tool may appear more than once with distinct inputs. For dependent steps and approved actions use the [host workflow runner](WORKFLOWS.md). The router preserves order and returns individual outcomes. The home summarizes them locally. A partial response can include pending jobs, approval requests or uncertain outcomes. Retrieve a pending job with `acp_result` and its original ID. Never repeat the batch to recover one result. A private connector still requires owner review. Payment, reservation and messaging operations stay on their separate approval path.

The home must classify inputs and obtain permission. A string pattern cannot determine whether a project name is confidential. For social research, ask for an approved public search term if none is available. Never derive it from a private connector response without separate permission.

## How selection works

- A named provider pins identity. Ambiguity, revocation and unmet policy stop that branch.
- In a mixed pool, comparable offers take precedence over an unquoted route at equal priority. Eligible native peers and [quote adapters](WORKFLOWS.md#compare-live-terms) negotiate concurrently for the same read skill and locale. This portable bridge accepts zero context keys. It ranks price, retention, ETA, then configured priority and provider name. Use the full SDK for context-bearing offers.
- A higher explicit direct priority can select a preauthorized adapter. Unknown remote retention or cost carries no numeric guarantee. Set `requireOffer: true` on a capability grant or set `ACP_REQUIRE_OFFERS=1` for the home read selector to exclude direct paths. A rejected or uncertain negotiation never triggers automatic disclosure to a direct adapter.
- An offer is a declaration. Request traces can demonstrate which recipient received input. They cannot establish subsequent deletion by that recipient. Verify data handling separately.

[Adapter factories](adapters.mjs) support direct A2A text responses and an authorized Poppy API GET. Install the returned function as `readAdapter` on a trusted grant with `transport: "a2a"` or `"poppy"`. Pin the endpoint and projection in code. Supply `authorize(url, method)` from the host's credential store, including any proof required by the service. Do not accept URLs, headers or callbacks from models. Use the [Poppy operations path](POPPY.md) for actions.

## Durable Task host

Use Node 24 and a private SQLite file on local disk. This optional experiment requires a bilateral A2A Task agreement. ACP 0.1 defaults to direct responses. Connect the runtime at the authenticated home boundary where the owner and original thread are known.

```js
import { ledger } from "./tenancy.mjs";
import { taskRuntime } from "./task-runtime.mjs";
import { callNative } from "./native.mjs";

const db = ledger("/private/acp/state.sqlite");
const account = db.scope(authenticatedOwnerId, {jobs: 64, operations: 100});
const runtime = taskRuntime(account, {
  resolve: (origin, principal, acceptId) =>
    vault.authorize(authenticatedOwnerId, origin, principal, acceptId),
  deliver: event => conversations.appendOnce(authenticatedOwnerId, event)
});
const result = await callNative(grant, approvedSubject, secrets, undefined, {
  runtime, principal: providerAccount, thread: originalThreadId
});
```

The application supplies the named variables and both callbacks. Resolve must check the current grant and return the exact origin, principal and token, plus an optional unique pushToken per acceptance. Deliver receives thread, idempotencyKey, state and optional output. Validate the skill's output contract at the host. Enforce current thread access and atomically deduplicate and append by key. Return true only after committing. At-least-once delivery can repeat after a lost acknowledgment. Bound callback time below the 60-second lease, including network time.

- Start `runtime.run(abortSignal)` once per active tenant at startup to resume polling and delivery. For manual control, invoke `runtime.step(job)` to check a pending result or deliver a queued outcome. The job is the original acceptance ID. A direct reply returns inline.
- For a granted task, `step(job, "subscribe")` reads a bounded SSE notification and fetches an authenticated snapshot. `step(job, "cancel")` attempts cancellation only on an acquired running job. Check the returned state. An idle worker may have missed the lease. A race with completion is resolved by reading the provider state.
- Register a dedicated HTTPS callback with the provider separately. Mount `runtime.webhook(job, request)` under a trusted tenant and job mapping. This receiver uses a dedicated bearer credential of at least 32 characters. It ignores notification contents and wakes the poller. No provider-supplied URL is followed.
- If the acceptance reply is lost, the reserved row remains uncertain. Reconcile with the pinned provider using the acceptance and offer IDs. Never create another acceptance. Only bind a manually recovered snapshot after authenticating its association with the original principal and thread.

The store accepts an already authenticated owner ID. Use distinct tenant-specific grants and secrets for `account.serve(request, env, grants, wait)`. Never use a client-supplied tenant header as authentication. This entry point supports the inbox state machine. Cloudflare hosted action alarms remain in [worker.mjs](worker.mjs). SQLite transactions coordinate processes sharing one local database. Multi-region replicas and automatic failover require a different storage backend.

Per-scope configuration supports jobs, catalog, operations, revisions, approvalMs, retentionMs and tasks. See [bounds](tenancy.mjs). Job and operation limits apply per channel. Tasks are capped per tenant, including retained terminal records. Quotas use trusted configuration only. Run `account.sweep()` periodically for every tenant. Audit rows contain event type, timestamp and hashed reference. Protect the database, WAL and backups as private data. Logical expiry does not prove physical erasure.

## Evidence and reproduction

- **Router integration.** A home agent requested public repository metadata and a recent social post without naming providers. Its call history showed two parallel requests and two pending responses. The repository result was observed first. The home combined both results into one reply in the original thread. The social receiver was running in the background. This records client observations, without server timing or a claim of native wire support.
- **Workflow runner.** Local tests exercised 19 steps at a concurrency limit of six. Separate fixtures exercised three independently reviewed actions through MCP, denied one action in a mixed outcome, and recovered a lost preparation response. No external transaction was made.
- **Wire.** [Specification-only peers](../../experiments/spec-only/README.md) exchange actual HTTP messages on loopback. A repeat run used eight pairings and the two-principal provider probe. These are project-run implementations.
- **Measured overhead.** [Results](benchmark.json) cover 100 runs per mode after five warmups. A direct echo uses one POST. Three ACP candidates use three card reads, three proposals and one acceptance. Only one endpoint received the synthetic input. The direct endpoint is an echo baseline. Body byte counts exclude HTTP headers and responses. Local timings exclude TLS, model execution, user review and internet latency.
- **Task and storage.** [Tests](federation.test.mjs) run a local HTTP peer, a durable restart, two owners, two database handles, authenticated wake-ups, cancellation races and an idempotent receiver. The remote agent and receiver are fixtures.

From the repository root, run the following commands.

```sh
npm ci --prefix sdk/typescript
npm run build --prefix sdk/typescript
node --test integrations/router/*.test.mjs
node integrations/router/benchmark.mjs
```
