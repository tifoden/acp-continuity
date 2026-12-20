# Signed delegation through MCP and the SDKs

Use this path for a capability requiring a verified execution receipt. For the original A2A exchange see the [0.1 baseline](../../spec/BASELINE.md). The v1 transport lives in the TypeScript SDK. The MCP router imports its generated portable build. The optional Python provider lives in the Python package. Neither SDK imports the lab.

## Reproduce locally

Use Node 24, npm, uv and a checkout of this revision. Run `make signed-check` from the repository root. It creates synthetic accounts, two loopback servers and a private temporary journal. It sends MCP tools/call through the real router and drives the same provider directly from the TypeScript client. No model or hosted service is required. See the [home test](../../experiments/extensions/sdk.mjs) and [provider test](../../experiments/extensions/sdk_peer.py).

Build the TypeScript package with `npm pack ./sdk/typescript` after the check. Install the Python package from the repository root with `python -m pip install '.[signed]'` in a virtual environment. Use the checkout for these APIs until your chosen registry release includes them.

## Home

```js
import { Router, discoverSigned, enrollSigned } from "acp-continuity-client";
import { SignedStore } from "acp-continuity-client/journal";

const store = new SignedStore(privateDatabasePath);
const scope = store.scope(authenticatedAccount, originalThread);
const load = () => discoverSigned(directoryOrigin, pinnedDirectoryKey, store.checkpoint);
const peers = await enrollSigned(load, async (issuer, origin) =>
  vault.localGrant(authenticatedAccount, issuer, origin)
);
const client = Router.signed(peers);
const options = {
  effect: "read",
  policy: { maxPrice: 0, maxRetention: 60, maxEta: 5000, minRecovery: 10 },
  context: { region: approvedRegion },
  journal: scope.journal,
  allow: review => permissions.checkExactDisclosure(authenticatedAccount, review),
  validate: value => typeof value.text === "string" && Object.keys(value).length === 1
};
const result = await client.delegate("org.example.lookup.v1", { query }, options);
```

The host supplies the named variables, vault and permission callbacks. A local grant contains home, token, privateKey, skills and allowed. Return undefined for an unlinked origin. Use a separate PKCS#8 Ed25519 private signing key per peer and raw Ed25519 public keys, both encoded as unpadded base64url. Static deployments can pass an array of these grants plus issuer, origin and publicKey directly. A dynamic publicKey resolver must recheck current authorization. Never expose private keys or an untrusted credential resolver to the model.

For writes supply effect write and an approve callback that displays the whole review to the authenticated user. The SDK signs only after explicit approval. Recheck thread access before publishing. Treat a post-dispatch exception as uncertain. Do not invoke delegate again to recover a result.

For each grant ID returned by scope.pending(), call scope.load(id) and then client.resume(saved.record, options, saved.receipt) using the original authorized account and skill validator. Reconcile unavailable or revoked references with the original peer. Never silently migrate them to another key. Use a scheduler with a deadline. The journal stores private plaintext and is scoped to one local SQLite database. Restrict file access, apply a local retention policy including backups and deduplicate conversation appends by signed receipt ID. A shared installation must supply an atomic Journal and authority checkpoint across hosts.

## MCP router

A trusted host supplies one policy object per capability and one configured route per credential. Keep the same object identity across competing routes. Use secrets by environment variable name. Construct these grants for the authenticated request at the host boundary.

```js
const policy = { ...options, limits: options.policy, outputKey: "text" };
const route = {
  enabled: true, effect: "read", transport: "acp", capability: "local.lookup",
  provider: localAlias, skill: "org.example.lookup.v1", pattern: "text",
  url: peer.origin, secret: "LOOKUP_TOKEN",
  signed: { issuer: peer.issuer, home: peer.home, publicKey: peer.publicKey,
    signingSecret: "LOOKUP_SIGNING_KEY", allowed: ["region"], policy }
};
```

A signed grant makes that capability signed-only, even if the grant is disabled or missing its credential. Set requireSigned on the permanent capability grant when the signed inventory may disappear. A named unsigned alternative is rejected. There is no automatic unsigned retry. The existing read-only tool accepts subject and optional provider. It returns a receipt ID and acknowledgment state. Signed writes use the explicit SDK approval path. Existing hosted operations retain their own review flow.

## Provider and identity

Instantiate acp_continuity.signed.SignedProvider with a private SQLite connection, operator configuration and a mapping of versioned skill names to SignedSkill instances. Configuration contains name, private (32-byte seed in hex) and accounts keyed by caller name with token, public (raw Ed25519 key in hex) and skills. Do not reuse the home PKCS#8 representation as a raw seed.

Mount manifest() on GET and receive(authorization, rawBody) on POST at /acp/extensions/v1 over HTTPS. Enforce the content type, reject compressed requests and cap the body at 65536 bytes before reading. Return the status and canonical response bytes with application/json and Cache-Control no-store. Run sweep() periodically even when idle. Use a dedicated connection per synchronous request. A handler must perform only pure reads or changes in the supplied SQLite transaction. External effects require their own atomic idempotency and reconciliation.

Use verifyApplicant against a preapproved origin and prove_origin at its proof endpoint. After operator verification, sign the directory via publish_directory with a separate authority key. See [trust, recovery and attachment bindings](../../spec/extensions/bindings.md). Serving an HTTPS challenge proves control of a key at that origin. Corporate identity and trust anchor provisioning remain operational decisions.

## Content

Use packData and unpackData in TypeScript, or pack_data and unpack_data in Python. ResourceStore is a bounded, volatile example. Use put to bind an object to the intended recipient and subject, pass only the descriptor in the signed request, and use revoke or sweep to remove it. Authenticate every download before calling serve. Never derive the authenticated scope from the descriptor itself. Map the issuer to a pinned storage service. Use downloadAttachment for HTTPS or read_attachment with an authorized streaming callback. No attachment bytes reach a parser before size, expiry and SHA-256 checks succeed.

## Reproducible comparison

Run `node integrations/router/comparison.mjs` after building the SDK. [Recorded results](comparison.json) compare a fixed HTTP destination, a bespoke A2A-style message fixture and ACP 0.1 over loopback. Each runs 100 measured lookups after five warm-ups. Two eligible peers alternate the lower quoted ETA. A third requests a disallowed field. Every run checks the actual recipient and rejects leakage of the private marker. The fixed destination does one request and wins the lower ETA half the time. Both negotiating implementations make seven requests and choose the lower eligible ETA every time.

The bilateral fixture implements just this contract. Its abbreviated card and messages do not represent a full A2A implementation. Local latency includes JavaScript validation and excludes TLS, inference, simulated wait time and human review. Lower quoted ETA is a selection metric. These measurements cannot establish adoption cost, internet latency or external interoperability.

## Paired cloud inbox

The Worker applies the v1 negotiation, policy and receipt envelope formats to public inbox reads. This is an internal binding between two gateway roles. Both keys belong to the operator. The remote bot authenticates using its existing paired receiver credential. Its vendor does not sign the answer. For an independently controlled provider key use the SDK transport above.

1. The existing MCP permission and capability checks select an inbox. The gateway signs a quote and offer for the local queue service, with zero gateway fee and a ten-minute job lifetime. These terms describe queue access only. They place no price or deletion commitment on another service.
2. The signed grant covers the inbox identity, subject and action. The queue reserves it with the new job under a Durable Object input gate. Its expiry bounds admission. Claims recheck the signed scope and active key generation. Duplicate submissions follow the existing job deduplication policy.
3. After receiver authentication and answer validation, the gateway signs the job ID and answer in a receipt. Result collection verifies the stored grant, terms, receipt and current generation before returning the answer. MCP clients receive the existing fields plus a signed object containing by, verified, epoch, grant, receipt and digest. These identifiers summarize the gateway check. They do not constitute a portable proof for a third party. A pending request still needs the home to collect its result.
4. Private reads, approved operations, OAuth and direct tools retain their separate contracts. Drain pending public jobs before upgrading an unsigned deployment. Public jobs without a proof cannot complete on this path.

### Key administration

Use the separate owner bearer over HTTPS at /admin/inbox-keys. Never give it to a model. GET returns revision and publicKeys. POST with X-ACP-Action set to rotate and If-Match set to the decimal revision atomically replaces both role keys. Stale rotation returns 409. A successful rotation immediately invalidates old jobs on the next check, including receipts awaiting collection. Wait for outstanding work to finish for a planned rotation. For emergency revocation rotate immediately.

A single durable authority serializes rotation and signing. Each inbox obtains fresh public state by internal RPC. A disconnected inbox cannot authorize from a stale cache. This is a single trust domain with online checks. It requires authority availability and adds RPC overhead. It provides no independent cross-operator consensus. Private key material lives in authority storage. Replacing the live key record does not guarantee erasure from infrastructure backups. The job lifetime controls logical availability, not physical erasure.

POST with X-ACP-Action set to probe exercises two isolated durable inboxes with synthetic jobs and no external dispatch. Run before and after a rotation. Both epochs should advance and both prior results should be unavailable. A second probe should report completed for the new generation. The probe tests distinct objects and does not assert geographic separation.

Run `node --test integrations/router/cloud-signed.test.mjs` for tamper and replay checks. With esbuild and Miniflare supporting the programmatic workers configuration on NODE_PATH, run `node integrations/router/verify_worker.cjs` for concurrent rotation, MCP collection and existing operation checks.

### Distinguish waiting from execution

For public reads, pending results include `phase`. An `awaiting_receiver` job is queued. A `receiver_processing` job has been claimed. If a queue stalls, check that the paired monitor is awake, can reach its existing watch endpoint and observes the correct account. Restore the original monitor and keep collecting the same job. Never start a second worker for an already claimed job. A local monitor can miss a full job lifetime during suspension. For unattended operation use an always-on receiver or a provider-supported wake endpoint.

Newly claimed reads bind three decimal Unix millisecond strings to the receipt output. The verified MCP summary returns those times as numbers. `queuedMs` is admission, `claimedMs` is receiver pickup and `completedMs` is accepted completion. To measure concurrent handling, subtract the latest claim from the earliest completion. A positive difference indicates overlapping claim windows subject to clock skew between inboxes. This does not measure time inside an external API. Older receipts can omit timing fields.

### Lost notifications

The cloud inbox records when a watch request first returns the event for a signed public read. If it remains unclaimed for 90 seconds after that observation and at least 30 seconds remain, a subsequent watch returns one fresh event ID for the same job. The old event cannot claim it. The grant, job ID and deadline do not change. There is no second notification after claim. A watch observation alone proves neither that the agent received the notification nor that it ran.

A delayed public job includes `wakeObserved`. False means the event has not been observed through watch. Check receiver availability first. True means the watch endpoint returned it. Check the wake handler and claim authorization. Neither condition authorizes a second submission.

## Checking offline completion

An authenticated owner can POST to `/admin/inbox-keys` with `X-ACP-Action: timeline`. The response lists active public inbox jobs with queue, claim, completion, first verified collection times (Unix milliseconds) and receipt IDs where available. The read does not wake a receiver or collect a result. Compare max(claimedMs) with min(completedMs) to distinguish overlapping processing from concurrent submission. Check the destination message time and receipt IDs separately. A verified collection does not prove the destination appended the message.

The [return profile](../../spec/extensions/return.md) also supports issuers that own their signing keys. The cloud inbox uses gateway attribution. Do not represent a gateway attestation as an issuer signature.

### Observed offline run

In one public read trial the user named neither a provider nor a tool. The home chose two existing connectors and collected both results in its cloud session. Relative to submission, the last desktop process was absent by 2.6 seconds. Both were absent in 165 process samples before reopening. The server accepted the two jobs 4 ms apart. Claim-to-completion intervals overlapped by 35.482 seconds. Both receipt IDs in the combined message matched the gateway records. Its displayed timestamp preceded desktop restart by about 38 seconds.

This is a single observation. Two earlier trials had concurrent submission but no overlap in execution. A desktop process persisted in some trials. The [local check](offline-evidence.mjs) compares sampled process absence, server events and destination observations. It cannot attest the observations, measure simultaneous CPU use or prove the physical computer was powered off. The home polled in the cloud. Signed callback interoperability is tested separately with local peers.
