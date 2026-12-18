# Approved operations

An optional router extension for compound reads, reservations, one-time payments and messages. The core ACP offer format and existing read-only receivers are unchanged. The reference deployment is single-owner. It does not turn a model's self-report into permission to spend or send.

## Follow an operation

1. A trusted receiver synchronizes its eligible registry. The home calls `acp_actions({})` and selects one exact tool. Each result includes the account alias, effect, required terms, and connector version. Keep the returned operation ID and expiry for one intent. Ask before choosing among ambiguous matches.
2. Send `acp_prepare({tool, operation_id, expires_at, terms})`. Only metadata is disclosed during discovery. The router stores the terms. No receiver gets them before approval.
3. The owner opens `/review` separately and checks the provider, account, action, complete JSON, revision and expiry. Only the owner can approve that revision. A chat response is insufficient.
4. A receiver claims approved work, checks the current account and quote, then invokes the exact local operation using the stable ID as an idempotency key. A changed price, date, recipient, message or expiry requires another approval. A connector must atomically reject changed terms at commit time.
5. Call `acp_status({tool, operation_id})` to recover the outcome. A replay of the same approval returns the existing state or receipt. Never generate another ID to recover from an unknown outcome.

### Terms

| Effect | Required input |
| --- | --- |
| read | A nonempty JSON object. Nested arrays, objects, integers, booleans and short strings are supported. |
| reservation | service, location, start with UTC offset, quantity, total_minor, currency, cancellation |
| payment | merchant, item, total_minor including fees, currency, payment_method alias, fulfillment, cancellation, recurring set to false |
| message | channel, recipient and exact body |

Use integer minor units. For example, 1299 USD minor units means USD 12.99. Never embed card details, credentials, access tokens, payment tokens or private keys. Keep the saved payment instrument at the merchant. Field and digit filters catch common mistakes but cannot identify every secret. Validate each service's complete schema locally, including allowed destinations, fees, account binding, limits and cancellation policy. Never infer permission from a tool annotation.

### Example

```js
const {tools, operation_id, expires_at} = await call("acp_actions", {});
const matches = tools.filter(t => t.effect === "reservation");
if (matches.length !== 1) throw Error("Select one provider");
const ref = {tool: matches[0].tool, operation_id};
const proposal = await call("acp_prepare", {
  ...ref, expires_at,
  terms: {
    service: "Train", location: "Seoul", start: "2031-05-01T15:00:00+09:00",
    quantity: 2, total_minor: 80000, currency: "KRW",
    cancellation: "Free until 24 hours before departure",
    journey: {destination: "Busan", seats: ["4A", "4B"]}
  }
});
// Show the owner the trusted review location. Resume on the same ID.
const status = await call("acp_status", ref);
```

Here `call` unwraps the first text block of an MCP result as JSON. A revision change uses the same tool and ID, the previous `revision` and a complete new set of terms. Status is always scoped to one paired receiver. Never switch providers after starting an operation.

## Bind a receiver

Set `personal: true` and `operations: true` on a dedicated, enabled inbox with its own credential. The inbox's standard `effect: "read"` flag is for legacy routes only. Leave out public capabilities on an operations-only inbox. Configure [owner authentication](PERSONAL.md) and a private home. Do not enable this on an existing bot until it implements the operation lifecycle.

```js
import {operationsHTTP, publishOperations, runOperation} from "./operation-client.mjs";
const exchange = operationsHTTP(origin, receiverKey);
const registry = () => host.currentAuthorizedBindings();
const sync = () => publishOperations({exchange, registry});
await sync();
host.onConnectorChange(sync);
host.onApprovedWork(() => runOperation({exchange, registry}));
```

The host supplies these callbacks. Refresh before the 24-hour catalog deadline. A headless receiver can call `runOperation` on an existing bounded timer with no idle model call. The legacy read webhook does not wake this queue. `POST /operations` accepts only a paired receiver and one of `sync`, `claim`, `reprice` or `finish`. Never give that credential to a home agent.

Each entry has a `binding` with exactly five fields, `connector`, `account`, `action`, `version`, `effect`. It also has a current `connected` boolean, a side-effect-free `preflight(terms)` returning authoritative terms and optional expiry, and `execute(terms, approval)` returning a confirmed status and short receipt. The [MCP adapter](operation-client.mjs) invokes the named method with a structured envelope of terms, operation_id, revision and expires_at. Use a local translator if a service has a different contract. Writes require an independently verified atomic idempotency guarantee. A flag cannot provide that guarantee by itself.

A receiver should preserve its claim reference until reconciliation. On a timeout, report `uncertain`. Verify independently with the provider before reporting completion using the original lease. No automatic redispatch occurs. A lost claim can require manual reconciliation. The router guarantees one claim per approved revision within its own ledger. It cannot ensure exactly-once execution by an arbitrary external provider.

## Limits and retention

The reference ledger bounds each receiver to 32 registered actions, 12 operations per rolling day and eight revisions after the first. New IDs contain the creation time and must be within five minutes of the server clock. A proposal lasts at most ten minutes. Terms are limited to 3,500 UTF-8 bytes and six nesting levels. The latest terms, revision metadata and receipts are retained for 24 hours from the ID timestamp, then collected. Earlier revision metadata excludes earlier payloads. Other services can retain their own data. Rotate receiver credentials and invalidate outstanding work when switching identities.

## Poppy interoperability

[Poppy Operations 1.0](https://personalagentprotocol.org/docs/1.0/extensions/operations) defines the company's operation ID, revision, terms and expiry. The [HTTP bridge](poppy.mjs) parses an approval challenge, checks the company's current terms and creates a user approval header with an opaque reference. The host must authenticate the company and keep the original request pinned to the same user, method, URL and body. Never send approval headers across redirects. Do not send the first request if it could commit without a challenge.

The bridge accepts a subset of HTTP challenges whose terms fit the selected ACP effect. The [Node client](POPPY.md) binds HTTP execution to a signed Poppy session and the original JSON request. See the verification table for the distinction between external checks and local operation fixtures.

Before choosing a company, `shortlist` filters public quotes by currency, maximum price, retention and latency. Unknown limits are excluded. Keep user data local until a provider has been chosen. The host is responsible for checking offer freshness and accuracy.

## Reproduce

From this directory, with Node 24, npm and uv installed, run the isolated checks below. Miniflare uses a local SQLite-backed Durable Object. The test sends ten approvals and twenty-four concurrent claims to the same operation and verifies one delivery and a replayable receipt. No merchant, card or messaging account is contacted.

```sh
npm ci --ignore-scripts
node --test *.test.mjs
deps=$(mktemp -d)
npm install --prefix "$deps" --ignore-scripts --no-save miniflare@4.20260730.0 esbuild@0.28.2
NODE_PATH="$deps/node_modules" node verify_worker.cjs
uv run --python 3.13 verify_hermes.py
```
