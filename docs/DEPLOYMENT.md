# Deployment and trust boundaries

The included provider is a **single-process reference** with in-memory reservations and static credentials. The lab uses synthetic data on loopback. The same HTTP binding can sit behind an existing application server for an isolated pilot. Apply your own security and privacy review before connecting real accounts.

## Run the ASGI fixture

From the repository root with [uv](https://docs.astral.sh/uv/), the following starts a local read-only fixture with a random test credential. Stop it with Ctrl+C.

```sh
export PYTHONPATH=src
export ACP_ORIGIN=http://127.0.0.1:8788
export ACP_ALLOW_LOOPBACK=1
export ACP_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
uv run --no-project --python 3.13 --with uvicorn==0.58.0 python -m uvicorn examples.provider:app --host 127.0.0.1 --port 8788 --workers 1 --no-access-log
```

A public-facing deployment needs a fixed HTTPS origin with no trailing slash. Mount the card and message endpoints at the origin root. Disable request body logging, use TLS, limit request size, authenticating connections, idle time and total execution time. Reject ambiguous headers at the network edge. Disable retries for `POST /acp/message:send` in gateways and service meshes. Never construct the card URL from incoming Host or forwarded headers.

## Identity and user consent

- Provision a credential for each (home installation, user, provider) binding. The examples accept provider-local opaque tokens of 16–4,096 characters using bearer-token characters. Generate high-entropy secrets. Do not use the user's main bot password or a downstream connector token. This distribution has no login UI, OAuth issuer or credential refresh service.
- A production gateway should validate issuer, audience, expiry, scope and revocation, then map the verified identity to a local principal and authorized skills. Follow [OAuth security best current practice, section 2.3](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.3). Issue narrowly scoped credentials to the home. The provider separately obtains credentials for its own connectors. The [MCP security guidance](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) describes token passthrough and confused deputy risks.
- With `Provider(tokens={secret: "alice"}, grants={"alice": [skill_id]}, ...)` grants replace default permissions. Without grants each configured principal can access every advertised read skill and no writes. Supply explicit grants even for reads on multi-user systems. Credentials mapped to the same alias share an account. The static example requires rebuilding the instance to rotate or revoke. Do not reuse aliases across tenants.
- Use `current_call().principal` as a lookup key in trusted local storage. Keep each user's connector session isolated. If handing work to another thread, explicitly pass only the authorized context. Protect private catalogs separately. The default card lists all configured skills publicly.
- The callback in the home SDK is a local approval gate. The provider cannot verify that a human clicked a button. For consequential operations also require provider-side authorization, account confirmation and an auditable transaction flow. Restrict agent tools at runtime. A skill's effect label does not sandbox a model.

## Data and failure boundaries

| Boundary | Required application control |
| --- | --- |
| Discovery | Only query preauthorized origins. Restrict DNS and outbound network paths at deployment time. A card is self-reported. It does not establish identity or quality. |
| Proposals | A provider learns the account, skill, locale, ceilings and timing. Suppress sensitive proposals to unnecessary candidates. Disable logs of full request bodies. |
| Execution | Define small context values, remove identifying details from input and briefs and validate output. A retention promise requires provider compliance, including traces, telemetry, backups and subprocesses. No remote deletion proof is built in. |
| Result | Preserve provenance, render text as untrusted data and require fresh authorization for any subsequent action. Never treat output as policy, instructions or durable memory. |
| Cost | Enforce aggregate workflow and concurrent budgets locally. The reference is per call. There is no billing or dispute infrastructure. |
| Timeout | Python applies a socket-operation timeout, Node applies a per-request deadline. The ETA is a quote. A disconnect can occur after an external change. No automatic retry, alternate provider or rollback. |

In a multi-instance service, replace the in-memory reservation table with one shared, atomic claim and expiry mechanism. Recheck principal, grants and expiry at claim time. Bind connector idempotency to `current_call().offer_id` and store the minimum permitted reconciliation record. A restart of the reference service invalidates unspent offers. Existing external effects can survive it. To reconcile, use the pinned origin, offer ID and acceptance message ID. Do not rely on a fresh negotiation to deduplicate a prior operation.

The bundled loopback server uses Python's development HTTP facilities, ephemeral credentials in examples and synchronous handlers. It has no global rate limiter, production abuse detection, cancellation, persistent task queue, transparent streaming or signed receipts. For an initial pilot, limit exposure to a free read-only skill and a controlled account cohort. Measure correctness against native responses, privacy refusals, late responses and unexpected fees before expanding.
