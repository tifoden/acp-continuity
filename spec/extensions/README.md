# ACP extensions · version 1

Independent draft. Implementations can exchange a workflow without an ACP Router. This document and [JSON Schema](schema.json) define an optional HTTPS binding alongside ACP 0.1. MUST, SHOULD and MAY follow BCP 14. A home keeps the user interface, plan, permissions and thread. Each peer sees only its own step. The [examples](vectors.json) use public test keys and a fixed clock.

## Discovery and compatibility

Start with independently trusted HTTPS origins, per-account bearer credentials and pinned Ed25519 verification keys in both directions. A key ID identifies one account at the origin. Resolve it locally, never from a message URL. Use separate signing keys per role and peer. Provision and revoke these bindings outside the protocol. Plain HTTP is allowed only on literal loopback for tests. Do not follow redirects, send cookies or fetch remote keys. All exchanges use UTF-8 application/json and Cache-Control no-store. Limit bodies to 65536 bytes. Use timeouts.

GET /acp/extensions/v1 without credentials returns a Manifest. POST at the same path with Authorization Bearer sends one signed message. Negotiate the exact integer version 1 and check the configured issuer and required features before disclosing input. Missing or incompatible discovery makes the extension unavailable. Ordinary 0.1 clients keep using their original card and A2A messages unchanged. A home MAY start a separate legacy request only if local policy permits it and no acceptance has been attempted. Never silently strip a required guarantee.

| Feature token | Required features | Contract |
| --- | --- | --- |
| negotiation | none | Quote and Offer, or Decline |
| policy | negotiation | Signed, single-use Grant bound to exact terms and input |
| receipt | policy | Signed Receipt for a completed grant |
| delivery | receipt | Recover and acknowledge a receipt |
| workflow | policy | Local Plan plus opaque step binding in Grant |

A provider may implement quote-only negotiation. Policy without receipt can validate grants offline. The execution binding requires negotiation, policy and receipt. Workflow composition and delivery are optional. The full interoperability test requires all five. Features are application profiles, not new 0.1 A2A message fields.

## Encoding and trust

Schema names are normative. Object keys are literal. Reject duplicate keys, invalid Unicode, unknown properties, non-integers and integers outside the schema. Dynamic objects are flat string maps. No path expansion, interpolation or Unicode normalization. Send the exact canonical JSON bytes using the [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) subset here (ASCII keys in lexical order, integer decimal, compact JSON, UTF-8 without BOM). Reject noncanonical signed envelopes. Hash means lowercase hex SHA-256 of the canonical value. Sign the canonical body prefixed by the UTF-8 bytes of "ACP-EXT-1" and one LF with [Ed25519](https://www.rfc-editor.org/rfc/rfc8032). Encode the 64-byte signature as unpadded base64url. An Envelope contains body and sig. Verify signature, schema, expected from and to, current account binding and authorization before state changes. Never treat possession of a valid envelope as bearer authentication.

IDs are fresh UUIDv4 lowercase. Times are Unix seconds. An expiry is exclusive. Errors have empty bodies. Return 400 for malformed data, 403 for authentication, trust or permission failures, 404 for unknown or foreign references, 409 for conflicting reuse, 410 for expiry and 503 for indeterminate execution. Return 200 with the signed response on success. Refusal or failure never authorizes a fallback after disclosure.

## Negotiation

Send a fresh Quote to each candidate in parallel, containing only routing metadata. Skill is a versioned contract agreed independently. The example skills below define the test contract. Offer binds the exact quote ID, issuer, audience, skill and effect. Its id is the offer ID. The provider retains the binding until expiry. A Decline echoes the quote ID. ETA is milliseconds, price is the fixed total in millionths of USD and retention is the maximum seconds after completion for user content including recoverable results. All three are required. Unknown values require decline. Offer expiry MUST be within 120 seconds of validation. The home rejects excessive terms and any requested context key outside the recipient's policy or absent locally. Compare eligible offers by ascending price, retention, eta and ASCII issuer ID. Select at most one. Do not send workload data to other candidates.

## Delegation policy

Grant is an instance of portable authorization signed by the home. It contains a new grant id, an opaque fresh step UUID, offer ID, hash of the entire Offer body in terms, exact input and precisely the requested context, an expiry no later than offer expiry and a positive revision. For writes, obtain explicit review of recipient, action, exact values, price, revision and expiry before signing. Set approved to true only after this review. Reads use false. The signature attests the home decision. It does not prove human presence. A changed intent requires a new quote, grant and review. Never replace an unresolved grant. The provider checks the active local account grant, effect, contract, freshness, context and all bindings independently. Atomically reserve the offer and grant ID before execution. Reject a second grant for that offer. If the same grant returns, recover its receipt or report its status without repeating the effect. Bind every lookup to the authenticated account.

## Execution receipt

Receipt is signed by the provider. Its id is also the delivery key. It echoes grant ID, step, price and revision. request is the hash of the Grant body. output is the exact successful result. completed is the completion time. Verify every binding, including the recipient and output contract. Never release a result on failed verification. Keep the signed grant, offer and receipt privately if later independent verification is required. A signature establishes attribution to a pinned key, not truthful execution or data deletion.

## Delivery

After a lost response send a signed Fetch with the original grant ID to the pinned provider. Return the same signed receipt while retained. Return 202 with no body for pending, 503 for uncertain and 410 when no longer recoverable. Never replay execution to recover output. A home atomically records a verified result in the original account and thread, keyed by provider and receipt ID, with a unique grant binding. A conflicting duplicate fails. Only after commit send signed Ack with grant ID, receipt ID and digest of the Receipt body. Repeated identical acknowledgments return 204 without a body. Persist a minimal replay tombstone independent of output. Purge the recoverable payload on acknowledgment or by the retention deadline, whichever comes first. Zero retention permits the inline response only. Recovery cannot be promised after that deadline. Deduplicate external conversation appends at the destination. There is no cross-system exactly-once guarantee.

## Workflow

Plan is a portable home-side document. Validate it in full before execution. List unique steps in topological order. after requires all listed predecessors. Each take entry also depends on its source. Copy only the named output field to a fresh input key, never overwrite an existing input. Require a local permission for each source, field, destination, resolved recipient and value. The plan grants no permissions. No transfer may change routing, effect or authority. Reject cycles, undefined references, duplicate targets and missing outputs. Block descendants on denial, uncertainty or missing results. Independent steps MAY run concurrently. Use one negotiation per step. Bind step UUIDs to the plan, original account and conversation locally. Only publish explicitly marked outputs after a final access check. Never send a whole plan, thread ID or sibling output to a peer.

## Interoperability fixture

At the fixture clock in vectors.json check all signatures and digest links before attempting HTTP. Use synthetic inputs and new IDs and keys on the network. Two providers support org.example.lookup.v1 (read, input query, output text identical to query) and org.example.note.v1 (write, input text, output saved identical to text). Both require exactly context region, the literal string EU in this fixture. No actual messages are sent. Exercise two independent lookups followed by an approved note using one lookup result. Check that a cheaper eligible issuer wins, a nonwinner receives no input, an invalid grant fails, a lost reply recovers and duplicate delivery creates only one local result. Refuse an unsupported version. Test vectors are examples, never production secrets.

## Field and transport details

All operation tokens, member names and feature tokens are case sensitive. The extension path is relative to the trusted origin. The endpoint has no query string. Reject non-identity content encodings. A Manifest is a canonical unsigned object. The issuer MUST equal the locally pinned peer ID. For POST use a standard Authorization header with the Bearer scheme. Credential and verification key MUST resolve to the same account. Request and response bodies are canonical Envelope objects. A signature covers body alone after the domain prefix. Hash inputs exclude both the prefix and signature. Test vector public keys are raw 32-byte Ed25519 keys in lowercase hex. The example file is pretty-printed for reading. Canonicalize each example envelope separately for transmission.

| Request | Successful response | Correlation |
| --- | --- | --- |
| Quote | Offer or Decline | quote equals the request id |
| Grant | Receipt or empty 202 | grant equals the request id |
| Fetch | Receipt or empty 202 | grant equals the original grant ID |
| Ack | Empty 204 | receipt and grant identify the committed result |

Reverse from and to on every response. Enforce sender, audience and key binding on each request. In Offer, keys lists the exact context fields. Compare price with maxPrice, retention with maxRetention and eta with maxEta. The same versioned skill identifies the output contract across providers. Use an identical set of limits for each comparison. Shared metadata may be sensitive. Never derive a skill ID or a candidate identifier from user data.

A 202 means accepted and pending. Wait at least one second before the first Fetch, then back off to at most 30 seconds between attempts. Stop at the host deadline and reconcile privately. An expired offer does not cancel accepted work. If delivery is absent, require inline completion. A duplicate grant may retrieve the original result after expiry only if it was already committed for the authenticated principal. A fresh grant after expiry always fails. Keep a pending reservation durable across crashes. For non-transactional effects use an idempotency key and reconcile uncertain outcomes before reporting success. Never sign a successful receipt for pending work.

The original owner and thread, signed grant, pinned peer, accepted terms and delivery key belong in the home journal. Save them before dispatch or acknowledgment as applicable. Authorize thread access on every publication. A workflow may choose to publish nothing. The plan is local configuration and MUST NOT be used as proof of a grant. These definitions cover successful execution and retrievable results. They do not define a general cancellation or compensation protocol.

## Optional bindings

[Key distribution, recovery policy and structured data](bindings.md) specify directory proofs, revocation and scoped content references for participating skills.

See the optional [conversation return profile](return.md) for signed callbacks and offline recovery.
