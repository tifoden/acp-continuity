# Poppy receiver profiles

A home assistant asks for a result. The receiver discovers supported methods, authenticates to the company and retains the credentials. Only the owner can approve a specific proposal. Start with [the receiver setup](POPPY.md).

## Authorize a service

- **Direct sign-in.** Pass `dpop: true` to `connect` for an issuer advertising ES256. Use `await client.signIn(callback, scope, { pushed: true })` for PAR. The client sends a proof on PAR, token and bound resource requests, uses a separate nonce cache for the authorization server and resources, and retries an explicit nonce challenge once. It rejects a bearer downgrade. A client holds one ephemeral key for its lifetime. Use one client per user.
- **Mediated sign-in.** Use trusted UI for the exact fields the company advertises. Call `client.mediated(scope, fields)`. If the result has a `finish` function, display the destination as untrusted text and pass the user-entered code directly to that function. A replacement challenge invalidates the old function. Keep credentials, codes, callback URLs and raw responses out of chat, telemetry and tool arguments.
- **MCP.** Pin a listed MCP endpoint in `apis`. Use `await client.mcp(url, { signedIn: true, tools: [] })` to get a JSON-RPC transport. It validates the resource document, requests a resource-specific token using the refresh grant, and carries the MCP session ID. The default tool allowlist permits discovery only. Reopen the transport after token expiration. Keep authorization and effect checks in the receiver.
- **Browser operations.** Enable Operations v3 and join with a fresh browser. The host can call `nextOperation()` when a company publishes an operation endpoint. Only HTTP 403 response headers from this browser and session can supply references. Render the offer and use `record` only after the owner approves the exact terms. Recording an approval does not establish that the page completed the action.
- **Messages and UCP.** `companyNotices` extracts HTTPS links, their actual hosts and plain-text notices. Never auto-open links. With `extensions: ["ucp"]` and a host-supplied `platform` profile, `capabilities.profile` returns compatible services, capabilities and payment handler versions. The host still implements UCP transport, checkout, payment instruments and Ask.

## Verify blind signing

Use Node 24. Run these commands in `integrations/router` after the ES256 setup.

```sh
npm ci --ignore-scripts
node --test poppy/auth.test.mjs
node poppy/blind-keygen.mjs
```

Publish only `.private/blind.public` as `POPPY_BLIND_JWK` alongside the existing EC public key. The following opt-in check uses a synthetic account on Cliffside and requests a PAR URI on Stays. It makes no booking.

```sh
export POPPY_CLIENT_ID=https://YOUR-HOST/poppy/agent.json
node poppy/auth-live.mjs
```

The demo runs both sides of [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474) in one process. To separate them, keep the private RSA key in an isolated service. Provide `blindRoot` with its public key and an authenticated opaque-byte signing callback. The signer must authorize the device and atomically consume one permit on every request. Dedicate the key to this purpose. No signing endpoint is published by the Worker. The device supplies fresh random JWT IDs and finalizes PS384 signatures locally. See [Poppy §10.7](https://personalagentprotocol.org/docs/1.0/spec) for the privacy and impersonation tradeoffs.

## Route a sandbox action

Use a dedicated [operations receiver](OPERATIONS.md) with no production grants. This test harness is for simulation only. Keep the generic production path's atomic idempotency requirement.

1. `inventory` reads a declared OpenAPI document with redirects disabled. It intersects current paths and methods with host policy and derives action names from operation IDs or summaries. Ambiguous names disappear. The version fingerprints the discovery and OpenAPI documents. Method names alone never grant authority.
2. Configure [Stays](poppy/sandbox.mjs) with the pinned rooms API and a scoped sandbox write grant for the stays endpoint. Obtain account consent first. Alternatively, [Print with Poppy](poppy/prints.mjs) accepts only the public agent sandbox or TLS loopback in agent-sandbox mode. The operator must register the client for the [public sandbox](https://github.com/spenciefy/print-with-poppy/blob/main/docs/SANDBOX.md). It may deliver real emails. Choose sample artwork, use fictional delivery information and never supply payment credentials.
3. Build a registry callback with `sandboxRegistry([policy])`. Use `publishSandbox(exchange, registry, allow, until)` to share explicitly approved summaries. Review every field in `allow`. Use a short deadline in Unix milliseconds, at most 15 minutes. Do not include private addresses, order links or login information. The business adapter remains responsible for showing the complete underlying quote to its user.
4. A home agent calls `acp_actions`, selects by effect and meaning, and submits the returned `quoted_terms` unchanged to `acp_prepare`. A substitution fails. Refresh expired offers before creating a new proposal. The separate owner review authorizes one revision. Never grant an agent the review credential.
5. Run `dispatchSandbox(exchange, registry)` on approved work. It claims one lease, rechecks discovery, terms and expiry, and returns a short receipt. A changed quote requires review again. Never retry an uncertain outcome automatically. Poll `acp_status` with the original ID. Sync an empty registry on shutdown.

## Evidence from 2026-12-18

| Surface | Observed |
| --- | --- |
| Cliffside Retail | Blind PS384 assertions and delegations, mediated code exchange, authenticated identity, MCP initialization and resource-scoped tool listing, revocation request |
| Stays | Accepted a pushed authorization request with DPoP. An unsigned-in Poppy session retrieved two rooms. The home assistant selected the discovered room search without a provider name and returned both rates. |
| Print with Poppy | Public sandbox refused the unregistered client identity. A separate loopback instance of the upstream server at revision `bae3a30` returned a native Operations v3 quote. The home assistant proposed the exact terms and the owner screen showed the pending payment. |
| Fixtures | DPoP nonce challenges and refresh binding, approval isolation, stale amounts, concurrent claims, website references and UCP profile intersection |

These observations establish specific protocol paths. They do not establish external booking confirmation, paid checkout, full UCP support or certification.
