# How two vendors agree on a capability

The protocol moves structured requests between separately authenticated agents. It cannot tell whether two undocumented functions mean the same thing. Define a shared skill contract before invoking a connector. Consumers can select providers by the contract without writing a dispatcher for each vendor.

## A starting point for native agents

The optional `acp.continuity.answer.v1` contract lets a home ask one selected specialist a read-only question. The `acp.continuity.` prefix is reserved within this draft for common examples maintained with the specification. Treat it as provisional. See the [JSON Schema](../spec/contracts/answer.schema.json), [Python wrapper](../src/acp_continuity/answer.py) and [runnable example](../examples/answer.py).

| Component | Contract |
| --- | --- |
| Input | `question` is one user-authorized string of 1–4,000 Unicode code points. |
| Context | The offer can require `regionHint` (1–120 code points) or `brief` (1–1,000), both or neither. A brief is a user-approved task summary. Keep full chat history at home. |
| Output | `text` of 1–16,000 code points in the negotiated locale and `sources` with 0–12 entries, each with a title and an HTTPS link. Return an empty array for no sources. No other fields are allowed. |
| Effect | Read only. The provider must restrict the model and its tools accordingly. Do not offer this capability with a bot that can act on instructions embedded in the question. |
| Failure | If the specialist cannot answer, it should explain that in `text` without fabricating evidence. A connector failure follows the protocol's execution error path. |

The schema root represents a **test tuple**. On the wire validate `$defs/Input` and `$defs/Context` separately when accepting and `$defs/Output` when returning a result. The output link pattern is a syntax check. Validate links separately before rendering. Do not fetch them automatically.

```json
{
  "input": {"question": "Where can I go for a walk nearby?"},
  "context": {"regionHint": "Riverside"},
  "output": {"text": "Try Greenway Park.", "sources": []}
}
```

Use a pool of specialists the home trusts for the current domain. The shared question ID does not encode topic expertise. A mixed pool needs an upstream selection policy. Good defaults are explicit user choices or a locally maintained domain-to-peer map. If a task needs typed slots, quotas or effects, publish a narrower skill and validate every slot. Never guess a binding from similar names.

## Create a new contract

1. Pick a reverse-domain ID under a domain you control, e.g. `org.example.travel.departures.v1` for a hypothetical example owner. Any provider can implement the same public contract. The identifier names behavior shared by every server that implements the contract. The `org.example` namespace in this project contains test fixtures only.
2. Specify a single effect and data model. For departures, agree on station ID authority, local time zone or UTC, timestamp precision, service-day boundaries, maximum result count, empty results and whether results are estimates. State what the service may never do, including booking.
3. Publish closed, bounded schemas and test vectors for input, output and context. Separate explicit task arguments from remembered preferences. Avoid a context property like `everything`. Pin schemas in your application, disable remote schema fetching and review any change.
4. Register your native function as a `Skill`. Check inputs on the home before delegation and again on the provider before any effect. Validate provider results at both boundaries. Use `current_call()` to select the correct locally linked account and locale. A tool name or account ID in the question must never grant access.
5. Add vectors for missing permission, unsafe fields, refusal, partial failure and replay. Run the [provider kit](../spec/README.md) against a dedicated fixture and your own domain tests separately.
6. Change the major ID for incompatible meaning, newly required input, different units or effects. Keep previous contracts available explicitly while clients migrate.

## Adoption process proposed for this draft

There is no central registry, submission fee or dependency on a particular model. A useful interop report records the extension URI, role, skill and versions, test date and exact failures. Publish sanitized vectors with the report. A proposed change should include a motivating workflow, disclosure analysis, backward compatibility, test vectors and at least one implementation. Before calling a release stable, seek separate home and provider implementations maintained by independent organizations, cross-vendor plug tests, review of data handling and a public change process. No such endorsement is claimed here.
