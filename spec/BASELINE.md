# First interoperable implementation · wire 0.1

**Scope** The smallest useful pair consists of a read-only provider and a home that can decline an offer locally. This guide selects a subset of [the wire specification](PROTOCOL.md) for the first implementation. It adds no messages or new extension version.

## What every implementation needs

| Decision | Shared rule | Operator choice |
| --- | --- | --- |
| Where can requests go? | Canonical pinned origins, exact matching interface, authenticated posts, no redirects. | How the user links accounts and discovers trusted origins. |
| What does the skill mean? | Match the same versioned ID, fields, effects and units. | Which skills to publish and which domains to trust. |
| What happens before selection? | Quote using limits only. Decline unsupported requests. No input or memory values. | How the provider estimates time and whether to compete. |
| Who chooses the provider? | Home checks hard limits and both disclosure policies before acceptance. | Ranking between eligible offers, vendor preference, latency or quality history. |
| What can the winner see? | The authorized task input and exactly the required, permitted context keys. | Which keys the user permits for this task and provider. |
| What happens after selection? | Bind one use to an authenticated principal. Verify result provenance. Never automatically retry an uncertain acceptance. | Native account implementation, local rendering and reconciliation UX. |

An implementation can use any language, database or model without linking an ACP package. No mandatory registry or central routing service exists. A specialist can start with one locale, one read skill, no remembered fields, zero retention after execution and zero price, provided those claims are true. Implementing writes, payments, streaming and multi-step planning is unnecessary for this subset.

## Implement the provider

Serve a public [card](fixtures/card.json) and a single authenticated message handler. Substitute your own origin and skill. An existing A2A server with an incompatible mandatory extension or endpoint layout can use a dedicated subdomain. This draft requires its extension on the advertised interface.

```text
on propose
    validate the complete envelope and constraints
    if skill, principal, effect, locale or limits cannot be satisfied
        return decline
    save (fresh offer id, account, skill, terms, expiry)
    return offer without invoking the connector

on accept
    validate account, expiry, exact keys and input
    atomically consume the matching reservation
    invoke the authorized read handler at most once
    return the correlated result or a sanitized error
```

Run [the provider probe](README.md) against a dedicated `org.example.lookup.v1` test skill. Its fixture identity is for testing only. For a real first integration, clone [the answer contract](contracts/answer.schema.json) into a trusted schema store and implement `acp.continuity.answer.v1` or agree on an existing domain contract.

## Implement the home

Start with two trusted providers. Use a local policy limiting disclosure, language, price and retention. Send [the proposal](fixtures/propose.json) to eligible peers independently, then validate [the offer](fixtures/offer.json) against that specific proposal. If both qualify, a local ranking chooses one. Send [the acceptance](fixtures/accept.json) only to that issuer, then verify [the receipt](fixtures/result.json). An expired, absent or invalid offer is never permission to expose the task elsewhere. No write support is needed for a read-only integration.

Run the [home harness](home/README.md) with a small driver. Its full suite tests the reference ranking and write approvals too. A read-only implementation should report those as unsupported features rather than claiming to pass the full suite. A different ranking may be protocol-compatible without matching the reference ranking. Publish the exact scope.

## Report evidence

Report the wire version, role, skill, supported effects, binding, test harness revision, peer implementation and failed or untested cases. A working pair demonstrates interoperability for that contract. This alone cannot establish account security, output quality or cross-company adoption. See [the change process](../GOVERNANCE.md).
