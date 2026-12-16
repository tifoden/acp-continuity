# Public proposal register

[GitHub Discussions](https://github.com/tifoden/acp-continuity/discussions) is the public forum. The [register](index.json) tracks proposals, review rounds and decisions. [0001](0001.md) is the first draft. Acceptance records a project decision. Release readiness and upstream adoption have separate [governance criteria](../GOVERNANCE.md).

## Submit a draft

1. Explain one workflow in Discussions. Include what A2A, MCP or local policy already handles. A [change issue](https://github.com/tifoden/acp-continuity/issues/new?template=proposal.yml) can track implementation. Use synthetic traces. Report vulnerabilities through the [private channel](../SECURITY.md).
2. Copy [the proposal and pull request template](TEMPLATE.md) to the next unused four-digit filename. Append an entry to [index.json](index.json) modeled on the initial Draft of 0001. List all authors by public handle. Choose `editorial`, `integration`, `contract` or `wire`. Classify by the strongest behavior affected. A change to required wire semantics always counts as wire.
3. Submit both files by pull request. Follow the [contributing guide](../CONTRIBUTING.md). A maintainer reconciles ID collisions before merge. Keep discussion, evidence and rationale visible even after withdrawal. Never recycle an ID. The first event has a null record. A discussion may be null until review opens.

## Open a review

A maintainer links the numbered Discussion, announces the exact revision under review, invites home and provider implementers, and appends a Review event with a link to the announcement. Allow at least **14 calendar days** in UTC before acceptance or rejection. For example, a round opened on March 1 may close on March 15 or later. Use ISO dates throughout. Material changes to behavior, disclosure, costs or compatibility return the proposal to Draft and require a fresh opening date and approvals. Preserve previous events.

| Current status | Allowed next status |
| --- | --- |
| Draft | Review, Withdrawn |
| Review | Draft, Accepted, Rejected, Withdrawn |
| Accepted | Draft, Superseded |
| Rejected, Withdrawn | Draft |
| Superseded | Terminal |

Record each transition in `history` with date, status, rationale and a public record. Keep the current status synchronized in the register and Markdown. Record the replacement ID when superseding. Link to a numbered Discussion, issue or pull request in this repository, optionally with a comment fragment.

## Review an implementation

Post an assessment against the announced revision. Include your implementation, role, organization, independent test instructions, results and any employment, funding or commercial interest relevant to the proposal. Use one assessment per reviewer per round. Preserve amendments in the linked thread. A maintainer records the latest position using the review opening date as `round`. This example shows the shape of a synthetic record.

```json
{
  "round": "2025-03-01",
  "date": "2025-03-05",
  "reviewer": "example-reviewer",
  "organization": "Example Implementer",
  "role": "home",
  "conflict": "none",
  "decision": "approve",
  "record": "https://github.com/tifoden/acp-continuity/discussions/123#discussioncomment-456"
}
```

Every wire or contract acceptance requires two non-author approvals from independent implementer organizations, one `home` and one `provider`. Each must disclose `none` for conflicts, link separate evidence and reproduce the shared exchange. Organizations under common control count once. Two SDKs maintained by this project count once. A reviewer with a conflict may provide evidence or object. A maintainer with a conflict recuses themselves from the decision. Keep the proposal pending when no independent decision maker is available.

## Object, decide or appeal

Use `approve`, `object` or `abstain`. Anyone may raise an objection. Include a failing case or describe the affected users. Log each objection in `objections` with `date`, `issue` and `record`, plus `resolved` and `resolution` set to null. Link each objecting review to its objection with the same record URL. Closure requires a resolution date and a link explaining the remedy or disposition. Unresolved objections or appeals block acceptance.

An unconflicted maintainer posts the disposition, evidence, remaining risks and rationale in the discussion, then submits the decision by pull request. Check the register against its previous revision for omissions. An author may withdraw early. Postponement returns the proposal to Draft. Describe migration and support dates before superseding an accepted change.

To appeal, reply in Discussions with new interoperability evidence or a specific process concern and link the decision. Record the appeal in `appeals` with the same fields as objections. A different unconflicted maintainer reviews the case publicly. An upheld appeal reopens the proposal in Draft for a fresh round. For terminal proposals, open a successor. A decision stands pending review. Record the resolution and preserve the original decision.

## Validate a change

From the repository root run

```sh
python3 -B proposals/check.py
python3 -B proposals/test_check.py
```

These offline checks cover structure, dates, transitions, recorded objections and approval requirements. Maintainers must verify identities, independence, evidence, appeal handling, record continuity and link contents. A passing check alone conveys no approval.
