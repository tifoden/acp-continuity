# Proposal for discussion · Negotiate disclosure before delegating a task

**Status** Unsubmitted community discussion draft. Working title ACP Continuity. This document does not assert A2A sponsorship or reserve a URI in the A2A namespace.

## Abstract

A home agent often has several specialists capable of the same job, each backed by a different signed-in service. Sending a message to all candidates can disclose the user's actual request multiple times. This proposal defines a constrained exchange over existing A2A direct messages. The home first obtains offers containing cost, retention, expected latency and required context keys. It then authorizes at most one provider to receive the task. The result stays correlated with the provider and accepted terms. The home retains its own conversation and memory.

## Motivation and fit

An [A2A Agent Card](https://a2a-protocol.org/latest/specification/) advertises skills. A2A messages can carry structured data, so individual integrators can already construct bilateral negotiation flows. Two unrelated implementations still need agreement on which fields can be sent before selection, how to express constraints, how to bind the chosen quote to an account, and how to handle a lost response. This proposal puts those rules in a reusable extension. It requires no new transport or core RPC.

A concrete case starts with two local-search providers. One asks for the user's district, the other for a phone number as well. Both learn that an authenticated home wants an English-language search within price and retention limits. Only the selected provider receives the search text and authorized district. If neither qualifies, neither receives any search text. A separate notes provider can receive just the validated place name after a new approval.

## Technical approach

* The draft advertises `urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9` via a required Agent Card extension on an HTTP+JSON endpoint. Version 0.1 uses `A2A-Version: 1.0`, `A2A-Extensions` and one structured data part.
* `propose → offer | decline` exchanges a versioned skill, locale, effect and ceilings without the question or memory values. An offer includes the minimal required key set and expires within 120 seconds.
* `accept → result` transmits the workload once. The provider checks the principal and claims the offer atomically. A lost reply is unresolved. The home never silently resubmits or switches providers.
* A strongly typed [common read contract](../spec/contracts/answer.schema.json) and optional specialist contracts sit above the envelope. Provider selection and topic classification are local. There is no broker or credential delegation standard in this proposal.

## Reproduction and evidence

Run `make check` from the source distribution. See the [wire specification](../spec/PROTOCOL.md), [portable fixtures](../spec/fixtures/), [four-way exchange report](../spec/evidence/matrix.json) and [test record](VERIFICATION.md). The Python and TypeScript stacks come from one project. Tests use local accounts and synthetic data. Independent implementations and field measurements are needed.

## Tradeoffs and questions for reviewers

1. The extra exchange prevents sending the question to losing bidders, at the cost of one more network round trip. How should a service report feasibility if it cannot predict price without reading the question? The draft requires it to decline if it cannot commit to a ceiling.
2. A skill ID and locale can reveal sensitive intent. Which minimal fields should remain mandatory? How should deployments describe disclosure to candidates even when no one wins?
3. The current profile uses a fixed same-origin endpoint and a required extension. Should a future revision support per-interface activation to coexist with unmodified A2A traffic on one card?
4. When execution status is uncertain, can an optional A2A Task mapping support reconciliation without retaining user content or creating another execution path?
5. What is the smallest interoperable read-only subset that two unaffiliated implementers could deploy? We welcome independent implementations and counterexamples from hosts, model providers and tool operators.

The intended next step is a discussion under the [A2A extension proposal process](https://a2a-protocol.org/latest/topics/extension-and-binding-governance/). A public issue should link a stable public snapshot of the sources and reports. Maintainer sponsorship and a later standards decision are separate from this proposal.

## Experimental Task binding

For a long read, the two peers can separately agree to return an [A2A Task](https://a2a-protocol.org/latest/specification/) after acceptance. This experiment requires explicit bilateral configuration and leaves the 0.1 direct-message profile unchanged. A provider must bind the accepted offer, caller and acceptance message to one task atomically. Record the authenticated origin, principal, task ID and context ID. Every snapshot carries `metadata[extensionURI] = {offerId, acceptId}`, where acceptId is the accepting message ID.

The caller uses authenticated A2A GetTask with the original credentials. On completion, one artifact with one data part contains an ACP result correlated to the acceptance. Validate skill, offer, price and reply ID before releasing output. Cancellation, failure and rejection close the binding. Reject unexpected identity, partial artifacts and state regression. Losing the initial response is an uncertain outcome and must never cause another acceptance.

[Snapshot validator](../integrations/router/task.mjs) and [negative tests](../integrations/router/task.test.mjs) cover this subset. The optional [Node host runtime](../integrations/router/FEDERATION.md) adds authenticated polling, cancellation, SSE wake-ups, a webhook receiver and durable recovery. It requires explicit agreement and an authenticated delivery adapter. It is separate from the router's inbox and requires further interop testing.
