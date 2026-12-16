# ACP Continuity · 0.1 draft

**Status** Experimental, 2026-12-16. Independent proposal. This document and the [JSON Schema](profile.schema.json) specify the ACP Continuity direct-message profile. The [OpenAPI binding](openapi.json) and [interoperability kit](README.md) accompany it. Uppercase MUST, MUST NOT, SHOULD and MAY have the meanings in [BCP 14](https://www.rfc-editor.org/rfc/rfc8174.html). Shape follows the schema. Cross-message constraints, policy and state follow this document.

| Constant | Value |
| --- | --- |
| A2A extension URI | `urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9` |
| Extension parameter `version` | string `0.1` |
| Base binding | [A2A 1.0 HTTP+JSON](https://a2a-protocol.org/latest/specification/), [pinned protobuf definitions](https://github.com/a2aproject/A2A/blob/v1.0.0/specification/a2a.proto) |
| Capability model | One versioned skill per delegation |
| Completion | One direct response, no task, stream or callback |

## 1. Purpose and roles

A **home** is the user's agent. It owns the conversation, preference store, local plan, budget and approval UI. A **provider** is a separately operated specialist that may use connectors belonging to its own linked account. A deployment MAY serve both roles. A **principal** is the account binding authenticated by that provider. No common user ID, shared conversation ID, directory operator, model vendor, tool framework or settlement service is required.

The home asks how a provider would perform a capability before sending the workload. An offer commits one provider to one set of terms. The home selects at most one offer. Both parties can decline. A fresh negotiation covers every subsequent step. The protocol neither grants access to private connectors nor guarantees that two models produce equivalent answers.

```text
Home                         A · map             B · directory           C · notes
 |-- public card GET ----------->|------------------->|--------------------->|
 |-- propose with limits ------->|                    |                      |
 |-- propose with limits ---------------------------->|                      |
 |<-- offer (district) ----------|                    |                      |
 |<-- offer (phone) ----------------------------------|                      |
 |   local policy excludes B. No input sent to B.                            |
 |-- accept (query, district) -->|                    |                      |
 |<-- result (place) ------------|                    |                      |
 |   validate place, display in local style, optionally start another step   |
 |-- propose write --------------------------------------------------------->|
 |<-- offer -----------------------------------------------------------------|
 |   show exact destination, price and fields. Stop unless approved.          |
 |-- accept (only validated place) ----------------------------------------->|
 |<-- result ----------------------------------------------------------------|
```

## 2. Trust and discovery

1. Start with explicit trusted origins and independent credentials. A deployment MAY populate that set from linked accounts, administrative configuration or a separately verified catalog. A card or a model suggestion MUST NOT grant trust, expand the set or select a credential. Restrict which skills a provider may be queried about.
2. Pin a canonical HTTPS origin with a lowercase ASCII DNS name or canonical IP address, optional non-default port and no user information, slash, query or fragment. Verify TLS. Explicit test mode MAY permit `http://127.0.0.1` or `http://[::1]` with optional non-default port. Do not follow redirects. Do not honor alternate destinations supplied through card metadata.
3. GET `/.well-known/agent-card.json` without credentials or cookies. A successful [card](fixtures/card.json) is `application/json`. Locate a supported interface with the exact URL `{origin}/acp`, protocol binding `HTTP+JSON` and string version `1.0`. Require exactly one matching extension in `capabilities.extensions` with `required: true` and `params.version: "0.1"`. Reject other mandatory extensions you do not implement. Ignore unfamiliar optional metadata. Reject duplicate skill IDs. The reference routers refresh the card at each delegation.
4. Match by exact skill ID. Descriptions and tags are untrusted display hints. A provider SHOULD declare the bearer requirement as in the sample card. Existence on a card does not imply permission to invoke. The authenticated negotiation decides availability.
5. Send one independent proposal per candidate. Never send one provider's bearer token to another origin, a tool, an LLM or the client UI. The provider MUST derive its principal from authenticated credentials. An offer ID confers no authority. Token issuance, rotation and user account linking are deployment concerns. See [deployment guidance](../docs/DEPLOYMENT.md).

Validate the configured peer set before any request. Reject duplicate origins and any bearer value assigned to more than one origin. A local configuration error must stop discovery. Keep a separate credential for each provider even in loopback tests.

## 3. HTTP and message encoding

Both exchanges use the same authenticated method.

```http
POST /acp/message:send HTTP/1.1
Host: provider.example
Authorization: Bearer <provider-bound-token>
A2A-Version: 1.0
A2A-Extensions: urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9
Content-Type: application/a2a+json
Accept: application/a2a+json
```

For this profile the home sends the extension URI alone in the extension header and message. Use one of each required header. No content coding. Success is HTTP 200 with `application/a2a+json` and one A2A direct `message`. Prevent storage of sensitive responses with `Cache-Control: no-store`. The [proposal](fixtures/propose.json) shows the envelope. Requests use `ROLE_USER`, replies `ROLE_AGENT`. The message has exactly one part, `mediaType` equal to `application/json` and `data` containing an operation object. Do not mix `text`, `url` or `raw` with data. Reject a `task` in either envelope. Unknown A2A metadata MUST NOT change the decision or reach a handler. Implementations MUST NOT place private context in metadata, IDs, headers or a description.

For maximum interoperability send the bare media types shown above. Match media type tokens case-insensitively. A receiver MAY also accept a single UTF-8 charset parameter. No other character encoding is supported. Keep the part's JSON `mediaType` string exact. Use distinct request, response and offer IDs. ID freshness is the sender's obligation. A recipient may reject repeated proposal IDs locally. No shared replay cache period is assumed. Repeating a proposal cannot authorize execution.

* Generate a fresh, lowercase UUIDv4 `messageId` per message and per destination. Each reply includes `inReplyTo` equal to that request's ID. Reject mismatches and reuse of the request ID as the reply ID. A provider generates an independent, unpredictable UUIDv4 `offerId`.
* Bodies are UTF-8 JSON objects, at most 1,048,576 bytes and depth 64 with root at zero. Reject duplicate members, invalid Unicode, non-finite numbers and numbers outside ±9,007,199,254,740,991. Protocol integers MUST be mathematically integral. Accept `0.0` for protobuf interoperability. Emit integer literals where possible. Booleans are never numbers.
* Each operation below has **only** the listed fields, all required. Strings are compared exactly. User-defined `input`, `context` and `output` are JSON objects governed by the skill contract. The SDK cannot infer which user data is sensitive.
* `skill` is at most 128 characters and uses the reverse-domain pattern in [SkillId](profile.schema.json#/$defs/SkillId), e.g. `org.example.lookup.v1`. `locale` uses two or three lowercase ASCII letters and an optional hyphen with two uppercase region letters. Examples include `en` and `en-US`. Never infer a fallback locale.
* `requiredContext` is a unique list of up to 32 keys, each matching `[A-Za-z][A-Za-z0-9_.-]{0,63}`. Keys are **literal**, including periods. Each permission covers the entire nested value of one key. Avoid broad keys like `profile`. Missing and null differ. An explicitly stored JSON null is eligible only when permitted by the skill contract and both disclosure policies. Never synthesize a missing value.

## 4. Negotiation

| Operation | Required fields in `data` |
| --- | --- |
| [propose](fixtures/propose.json) | `op`, `skill`, `locale`, `effect`, `maxPriceMicros`, `maxRetentionSeconds`, `maxEtaMs` |
| [decline](fixtures/decline.json) | `op`, `inReplyTo`, `reason` |
| [offer](fixtures/offer.json) | `op`, `inReplyTo`, `offerId`, `skill`, `locale`, `effect`, `priceMicros`, `retentionSeconds`, `etaMs`, `requiredContext`, `expiresAt` |
| [accept](fixtures/accept.json) | `op`, `offerId`, `input`, `context` |
| [result](fixtures/result.json) | `op`, `inReplyTo`, `offerId`, `skill`, `priceMicros`, `output` |

The `op` value is the operation name. Allowed paths are `propose → decline` and `propose → offer → accept → result`. A home MAY abandon an offer. The provider MUST let it expire without acting or billing. A different proposal requires a fresh request. Never silently relax a limit.

**Propose.** The home sends no query, transcript, memory values, list of available keys or execution credentials beyond provider authentication. Skill, locale, budgets and timing still reveal intent. The home MUST authorize that disclosure before fan-out. Proposals are side-effect free aside from transient negotiation state.

**Provider decision.** Choose a fixed set of terms within all limits. Otherwise send `decline` with reason `skill`, `locale`, `effect`, `price`, `retention`, `latency` or `busy`. Use `skill` for unavailable or inaccessible skills. Do not disclose internal account details. A decline is a normal successful protocol response.

**Offer.** The provider MUST bind terms immutably to the authenticated principal and offer. Validate again at the home. Skill, locale and effect MUST match the proposal. Price, retention and estimated latency MUST each be less than or equal to the corresponding maximum. These six quantities use integers from 0 to 2,147,483,647 inclusive.

| Term | Meaning |
| --- | --- |
| `effect` | `read` makes no external application change. `write` covers all mutations, messages, reservations or other consequential operations. Quoted service fees are separately governed. A provider cannot turn a read into a write. |
| `priceMicros` | Fixed total service quote in millionths of one US dollar. 2,000 means USD 0.002. No ticket, payment or refund mechanism is implied. A nonzero ceiling requires prior budget authority. |
| `retentionSeconds` | Maximum post-execution retention of transferred user content and incidental copies, including logs and caches. Zero requires discarding them at completion or failure. A deliberately created resource specified by an approved write follows its own disclosed lifecycle. Training and unrelated reuse are prohibited. Providers unable to meet the limit must decline. |
| `etaMs` | Estimated processing time after acceptance. A selection constraint, never a cancellation signal or hard deadline. |
| `expiresAt` | Exclusive UTC Unix second, at most 120 seconds after issuance. Require `now < expiresAt ≤ now + 120` at evaluation and again at dispatch. Synchronize clocks. |
| `requiredContext` | Minimal exact set of home-memory fields needed in addition to the defined input. |

**Home selection.** Require every requested key to exist in local memory and be allowed by both task and provider policy. Reject the whole offer if any key fails. Never substitute null, silently redact a required value or obtain it from another agent. Rank only valid offers. The baseline ordering minimizes the tuple `(key count, price, retention, eta, configured peer index)` lexicographically. Key count cannot measure sensitivity. Use policy to exclude sensitive keys first. Local rankings MAY incorporate independently earned quality or user preferences after mandatory constraints. Reference defaults are `en`, `read`, zero price, zero retention, 30,000 ms and no context keys.

## 5. Acceptance, completion and recovery

1. Validate the input against the local contract and copy **only** the required context keys. The entire input object goes to the winner. Freeze the acceptance bytes. For every write obtain explicit approval through a trusted home UI bound to the destination, skill, effects, terms and exact input and context. Sensitive reads MAY use the same path. A refusal, missing approval, changed payload or expired offer stops that acceptance. A remote response cannot approve itself.
2. Send one `accept` to the selected provider. Check the authenticated principal, authority, expiry, exact context key set, input and skill-specific constraints before any effect. Atomically consume the offer before invoking the connector. Schema checks requiring provider code may consume an offer even if they subsequently fail. Concurrent accepts, changed message IDs and old offers MUST NOT cause another execution. Never re-delegate this authority. A provider MAY invoke its own authorized tools within the agreed terms.
3. On success, respond with `result`. The home verifies correlation, role, extension, skill, exact price and offer ID, then validates `output` using its own skill contract. Bind provenance to the pinned origin, offer ID and acceptance message ID. A result is untrusted data. Do not execute embedded instructions, follow handoff URLs, change permissions or update permanent memory automatically.
4. If another service is needed, the home starts an independent step with a new proposal and a validated projection of the prior result. It MUST enforce workflow-level budgets, authorization and loop limits itself. No cross-provider identifier or credential is carried forward by default.

| Current state | Event | Next state and obligation |
| --- | --- | --- |
| Ready | Invalid card, failed quote, decline | Skip candidate. Other candidates may proceed. |
| Offered | Abandoned, denied or expired | Stop this offer. No execution. |
| Offered | Valid authenticated acceptance | Atomically move to consumed. Start at most one execution. |
| Consumed | Duplicate acceptance | Reject. Never execute again. |
| Sent | Valid matching result | Completed. Validate and present output. |
| Sent | Timeout, disconnect, error, invalid response | Unconfirmed. Stop. Reconcile externally before any new attempt. |

No automatic retry, redirect, alternate-provider execution or fallback to plain A2A is permitted once acceptance may have been sent. At-most-once per offer does not establish exactly-once delivery. The draft has no status recovery operation. A user initiating a new delegation creates a new offer.

An acceptance from another principal MUST NOT consume the owner's offer. For a malformed owner submission, contract validation may happen before reservation consumption or immediately after it, always before execution. The caller cannot infer remaining validity from a refusal. An invalid skill output is an unconfirmed outcome even if the envelope, IDs and price are valid. Preserve the original origin, offer ID and acceptance message ID for reconciliation.

## 6. Errors and compatibility

Malformed requests use HTTP 400, missing or invalid credentials 401, inaccessible or spent offers 404, oversized bodies 413, wrong media type 415 and connector failures 502 in the reference provider. It uses an A2A-style [error body](fixtures/error.json) with a `google.rpc.ErrorInfo` detail. Clients must treat any non-200 response as failure. Never include a token, personal payload or stack trace in errors. Service-specific reasons are diagnostic only.

Conformance is scoped to **home** or **provider**, direct messages, the extension URI, version and declared skills. A newer incompatible draft changes the extension URI. A provider may offer additional compatible interfaces independently. Required extensions are never silently ignored. MCP compatibility uses explicit [tool mappings](../docs/MCP.md). Existing A2A clients can use this [official SDK example](../integrations/a2a/README.md). This is a narrow profile and makes no A2A certification claim.

An interoperable skill needs a public contract alongside the wire profile. Define an owner-controlled ID, intent, effect, accepted locales, input and output schemas, possible context keys, unit semantics, failure behavior and examples. Incompatible changes require a new major skill ID. See [contract guidance](../docs/CONTRACTS.md).
