# ACP Continuity for TypeScript

The optional npm CLI uses the bundled Python bridge. Install uv or set ACP_PYTHON to a Python 3.11+ interpreter with mcp==2.3.0 for MCP. [Connect existing agents, approve a write and resume a Task](https://tifoden.github.io/acp-continuity/docs/bridge/).

This Node.js 22+ ESM package implements both a home router and a read-only provider for the ACP Continuity 0.1 wire draft. Both work without Python or runtime dependencies.

```sh
npm install https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz
```

## Try a real exchange

From this directory run the Node tests with the first two commands. The optional cross-language check also requires Python 3.11+.

```sh
npm ci
npm test
npm run test:interop
```

The last command starts a Python provider on a loopback port with a temporary token. A Node client discovers its district lookup skill, handles a locale mismatch, blocks an unauthorized context request, and succeeds with authorization for one field. The Python test checks every handler call. No hosted bot account is needed.

## Use in an application

Run `npm pack` after `npm ci` and install the resulting tarball in the consuming project. For example, from the consuming project run `npm install /path/to/acp-continuity-client-0.4.0-draft.1.tgz`. Configure a canonical HTTPS origin with no trailing slash or path and a distinct provider-issued bearer token for each peer. The example assumes that the provider implements the lookup skill used by the interoperability test.

```ts
import { Router } from "acp-continuity-client";

const skill = "org.example.district.lookup.v1";
const origin = process.env.ACP_ORIGIN;
const token = process.env.ACP_TOKEN;
if (!origin || !token) throw new Error("Configure the provider first");

const home = new Router([
  { origin, token, skills: [skill], contextKeys: ["district"] }
], { timeoutMs: 10_000 });

const result = await home.delegate(skill, { query: "quiet café" }, {
  policy: { locale: "en-US", allowedContext: ["district"] },
  memory: { district: "Riverside", unrelated: "stays here" }
});

if (typeof result.output.value !== "string") throw new Error("Unexpected result");
console.log(result.provider, result.output.value);
```

Use `await home.discover()` to inspect supported skill IDs without credentials. The return value contains one `{provider, skills}` per configured peer, in order. A `null` skills list signals an incompatible or unreachable card. The router always checks a fresh card during delegation.

## Offer a skill

This local provider implements the district example above. Run it in a separate Node process. Use the same temporary token in both processes. For a local client, use the printed origin and explicitly set `allowLoopback: true` on its router. Call `await server.close()` when the application shuts down.

```ts
import { Provider, serve } from "acp-continuity-client";

const id = "org.example.district.lookup.v1";
const token = process.env.ACP_TOKEN;
if (!token) throw new Error("Set a temporary ACP_TOKEN");

const provider = new Provider({
  name: "District demo",
  credentials: [{ token, principal: "demo-account", skills: [id] }],
  skills: [{
    id, description: "Echo a question with its district",
    locales: ["en-US"], requiredContext: ["district"],
    validateInput: (i, c) => typeof i.query === "string" && typeof c.district === "string",
    handler: (i, c) => ({ value: i.query!, area: c.district! }),
    validateOutput: o => typeof o.value === "string" && typeof o.area === "string"
  }]
});

const server = await serve(provider);
console.log(server.origin);
```

A provider can expose several skills with different `locales`, `requiredContext`, `etaMs`, `priceMicros` and `retentionSeconds`. Every credential has an explicit list of grants. The optional third handler argument contains `principal`, `skill`, `locale`, `offerId` and `messageId`. Use the authenticated principal to choose a provider-local account. The optional input and output validators run synchronously and must return literal `true`. The handler can return a JSON object or a promise. Use read-only connectors and implement the advertised data retention policy. The provider declines write proposals.

For a TLS deployment mount `provider.handler("https://agent.example")` as a Node HTTP request listener behind the trusted TLS terminator. Configure the advertised public origin explicitly. Set request limits and timeouts at the gateway. Pending offers are bound to a single credential and consumed in memory before calling application code. Run one process per origin with this implementation. Multi-worker deployments need a shared atomic reservation store. The defaults are 60 seconds and 4,096 pending offers, configurable via `ttlSeconds` and `capacity`.

To exercise the independent conformance kit against Node, set two different disposable credentials in `ACP_TEST_TOKEN` and `ACP_TEST_OTHER_TOKEN`. After building, run `node test/provider.mjs` with stdin open. This fixture advertises `org.example.lookup.v1` in English. In another terminal at the repository root, use the same credentials and pass its printed origin to `python3 spec/conformance.py --allow-loopback --origin ORIGIN` with `jsonschema` installed. End the fixture by closing stdin or sending SIGTERM.

## Make a routing decision

1. Configure up to 64 trusted peers. An optional peer `skills` list restricts which proposals can reach that peer. An empty list denies all skills. The router never follows redirects. Enable `allowLoopback: true` only for tests on literal HTTP loopback origins.
2. Choose a versioned skill ID whose input and output contract your application knows. Pass only the approved task input as the second argument. The selected provider receives **that entire object**. Keep transcripts and credentials out of it.
3. The router sends the skill, locale, effect and limits to eligible peers in parallel. Treat these fields as disclosures. The default policy requests an English read, zero price, zero seconds of retention and an ETA of at most 30 seconds.
4. The provider's required keys must be available in memory and permitted by both `policy.allowedContext` and any peer `contextKeys` restriction. The task allowlist defaults to empty. Each authorized key includes its whole nested value. Make each key as specific as possible.
5. The router prefers fewer required keys, then lower price in millionths of a US dollar, shorter retention in seconds, shorter estimated latency in milliseconds and finally earlier peer order. `result.decisions` reports why each peer was selected, eligible or skipped. A provider's stated terms depend on its own enforcement.
6. Only the winning provider receives an accept. Validate `result.output` against the skill contract and treat it as untrusted data. The router never executes output or writes it into home memory.

## Approve writes

Use `policy.effect = "write"` with a trusted application callback. The callback receives a frozen view of the exact provider, terms, input and context for this action. Present those values to the user and return literal `true` only after approval. The same callback can gate sensitive reads.

```ts
import type { Approval, Router } from "acp-continuity-client";

async function submit(home: Router, confirmAction: (a: Approval) => Promise<boolean>) {
  return home.delegate("org.example.draft.save.v1", { title: "Review" }, {
    policy: { effect: "write", maxPriceMicros: 0 },
    approve: confirmAction
  });
}
```

## Handle failure

Catch `DelegationError` and inspect its `code`. The SDK does not forward raw provider error text.

| Code | Meaning |
| --- | --- |
| `invalid-config`, `invalid-request` | Check origins, token format, policy, JSON values and sizes. |
| `no-route` | No eligible quote. Inspect the error's `decisions`. |
| `approval-required`, `denied`, `expired` | Approval was missing, refused or too late. No accept was sent. |
| `replay`, `capacity` | Duplicate offer or full local replay cache. |
| `uncertain` | Acceptance was attempted. Reconcile with the provider using `provider`, `offerId` and `messageId` before any new attempt. Never retry automatically. |

The client keeps up to 4,096 consumed offer IDs per router for 120 seconds. This is an in-memory safeguard. Providers still need atomic one-shot execution and their own controls for distributed side effects. The router never retries or fails over after attempting acceptance.

Each HTTP exchange has its own `timeoutMs` limit, defaulting to 30,000 ms. Approval time is independent, and the offer is checked again just before dispatch. Each body is limited to 1 MiB and JSON depth 64. Supply plain JSON objects without getters, class instances, sparse arrays, unsafe integers or non-finite numbers. Bearer tokens stay server-side. Keep HTTP debugging and payload logging disabled for sensitive traffic.
