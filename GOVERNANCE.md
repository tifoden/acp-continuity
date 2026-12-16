# ACP Continuity change process

**Proposed process for public review.** This kit is an independent draft. It has no standards-body charter, external steering committee, registered authority or official certification program. The [license](LICENSE) covers the specification, fixtures and original code. Any team can implement either role without a membership, hosted dependency, mandatory registry or approval from this project.

## Preserve a small core

| Shared wire behavior | Optional contracts and integrations | Local product policy |
| --- | --- | --- |
| Discovery, authenticated proposals, quote bounds, field minimization, consent rules, result correlation and no automatic retry after acceptance | Common questions, typed domain skills, MCP gateways, native APIs and provider adapters | Linked accounts, intent detection, vendor preferences, quality weights, user interface and memory storage |

A new domain can share a versioned contract without changing the core. A new runtime can implement the HTTP binding without porting either SDK. Keep ML model selection and pricing algorithms local. Never require a particular vendor ID to participate.

## Submit and decide a change

1. Start with a written problem and concrete user workflow. Describe the best existing A2A, MCP or local implementation and its remaining limitation. Classify the change as editorial, integration, contract or wire.
2. For wire or contract changes, attach a before/after exchange, machine-readable shape, privacy and cost analysis, migration plan, refusal path, a failing interoperability case and reference code. Record alternatives and who bears the integration cost.
3. Review in public once a project venue exists. Seek separate home and provider reviewers. Record conflicts, objections, test results and the rationale for accepting, revising, postponing or declining the proposal. A draft can ship before consensus, with its draft status visible.
4. For this project's proposed stable process, require reviewers from at least two independent implementer organizations for changes affecting wire behavior. The author cannot count as both sides. Unresolved compatibility or data-disclosure objections keep the change in draft. A reviewer can request reconsideration with new interoperability evidence.
5. If a proposal is later accepted by an upstream standards project, its own governance applies. An external submission is a separate action.

## Compatibility

* SDK release numbers and wire versions are separate. Kit 0.1.1 retains extension `urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9` and wire version `0.1`. The previous 0.1 kit can interoperate with this kit on shared capabilities.
* The core payloads are closed. Adding a field to an existing operation breaks strict readers. Use a different extension identifier for an incompatible wire change. Explicitly negotiate supported versions. Never downgrade to unnegotiated execution.
* A meaning, effect, unit, required-field or incompatible validation change needs a new major skill ID. Update fixtures and test old/new pairings. Document the migration and overlap period before withdrawing support.
* Reports must identify roles, effects and skill versions. A pass on a fixed-price read fixture does not cover writes, payment authorization or equivalent output quality.

## What would justify a stable release?

These are proposed project criteria, not claims of approval by another organization.

| Evidence sought | Present status |
| --- | --- |
| Two separately implemented language stacks with real cross-language traffic | Python and TypeScript, maintained in this repository. [Results](spec/evidence/matrix.json). |
| Conformance tests that can run without either SDK | [Provider](spec/README.md) and [home](spec/home/README.md) harnesses with public fixtures. |
| Real deployment with no forced vendor migration | Local [MCP-to-HTTP pilot](integrations/http/README.md). Production deployment remains unverified. |
| Two unrelated organizations implementing opposite roles and reproducing a shared contract | Open. Two stacks in this repository count as one project. |
| Independent review of consent, deletion, recovery and operational risks | Open. [Current boundaries](docs/DEPLOYMENT.md). |
| Transparent change history, maintainers and compatibility window | This proposal and [release notes](CHANGELOG.md) start the record. Public stewardship remains open. |

The [MCP change process](https://modelcontextprotocol.io/community/sep-guidelines) and [A2A extension process](https://a2a-protocol.org/latest/topics/extension-and-binding-governance/) are useful precedents. The accompanying [extension discussion draft](docs/A2A-PROPOSAL.md) follows A2A's problem, motivation and approach structure.
