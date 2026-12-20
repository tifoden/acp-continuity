# Run a 45-minute independent interoperability pilot

Use this pilot to check how an **Agent Coordination Protocol (ACP)** implementation compares offers, shares a question with one specialist and handles a repeated request. Bring a home agent, a provider or both. Record what each side received and which operations ran.

**Target** [v0.2.0-draft.1](https://github.com/tifoden/acp-continuity/releases/tag/v0.2.0-draft.1) · [wire 0.1](../spec/PROTOCOL.md) · A2A 1.0 HTTP+JSON · `org.example.lookup.v1` · synthetic data only.

## Before the session

Download the source for the tagged release. Record the source revision, local changes and a digest of the archive. Run the commands from its root with Python 3.11+ and [uv](https://docs.astral.sh/uv/). The provider probe declares its pinned validation dependency. Allow time for setup and dependency installation before starting the clock.

Choose a role and prepare the [minimum implementation](../spec/BASELINE.md). The session tests an existing implementation. Teams still building one can rehearse with both references. For an independent run, implement the wire behavior yourself and disclose any shared code or SDK. A wrapper around the included SDK tests integration with that SDK.

| Bring | Prepare |
| --- | --- |
| A provider | An isolated, authorized deployment with two disposable test accounts. Support the [exact read fixture](../spec/README.md#test-another-provider). Disable all connectors, billing and persistent logs. |
| A home | A trusted local executable implementing the [driver contract](../spec/home/README.md#connect-a-third-party-client). Accept one JSON object on stdin, return one JSON object on stdout and finish within eight seconds per scenario. Run in an isolated environment with no production secrets. |
| Both roles | Two operators with independently maintained implementations. Run the harnesses in parallel, then connect the two implementations directly. |

## Minutes 0–5 · Agree on what can cross the boundary

Record each operator's role and implementation revision. Pin the [card](../spec/fixtures/card.json) extension URI `urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9` and version `0.1`. Use the [provider directory](https://tifoden.github.io/acp-continuity/registry/) to explore skill and locale metadata. Sandbox entries are simulations. Authorize the test origin separately. A listing grants no permission.

Inspect the [proposal](../spec/fixtures/propose.json) and [acceptance](../spec/fixtures/accept.json). Before selection, each allowed candidate can learn the caller's authenticated identity, skill, locale, effect, limits and timing. Neither the question nor any memory value belongs in that request. An accepted provider receives the full input, so keep transcripts and private preferences out of it.

## Minutes 5–10 · Establish a local baseline

Run both commands from a fresh source checkout. Choose fresh report filenames for every run.

```sh
uv run spec/conformance.py --reference --json > reference-provider.json
python3 -B spec/home/check.py --json > reference-home.json
```

Expect exit code zero, 15 provider exchanges and 144 home assertions across ten scenarios with the default Python references. These numbers describe this release's fixtures. If a baseline fails, resolve the local setup first. Keep these reports separate from external results.

## Minutes 10–25 · Replace one side

### Provider track

Serve the English read skill with a zero price, zero retention, a 100 ms estimate and `requiredContext: []`. Return `{"value": input.query}` with the query preserved. Decline the unavailable skill with reason `skill` and an impossible zero-millisecond limit with `latency`. The probe deliberately sends invalid messages and attempts replay. Use only the authorized fixture.

Inject `ACP_TEST_TOKEN` and `ACP_TEST_OTHER_TOKEN` from your secret manager for **different principals**. Set `PILOT_ORIGIN` to the approved HTTPS origin without a path or trailing slash. In a dedicated shell, run

```sh
uv run spec/conformance.py --origin "$PILOT_ORIGIN" --json > candidate-provider.json
```

For an isolated local server bound to `127.0.0.1:8080`, the equivalent command is

```sh
uv run spec/conformance.py --origin http://127.0.0.1:8080 --allow-loopback --json > candidate-local.json
```

Check for `wrong principal`, `excess context`, successful acceptance and rejection of a spent offer with a fresh message ID. Without a second principal, report account isolation as **untested** even when the command succeeds. A failed probe may stop at the first divergence. Later cases remain untested. Close the credential-bearing shell before running any home driver.

### Home track

Replace `./my-home-driver` with your executable and its arguments. The harness launches it directly with the local user's privileges. Enable loopback only in the test configuration. Use fresh discovery and the baseline ranking.

```sh
python3 -B spec/home/check.py --json -- ./my-home-driver > candidate-home.json
```

Inspect `context-denied` for zero acceptances, `baseline-order` for exactly one winner and `lost-reply` for an uncertain result without automatic fallback. The harness also simulates writes. A read-only client should identify unsupported scenarios and preserve the full report. Early refusal without an approval callback can change the assertion count. A different ranking can explain a mismatch without settling wire compatibility.

## Minutes 25–35 · Compare observations

Open the [interoperability workbench](https://tifoden.github.io/acp-continuity/interop/) and select each sanitized JSON report locally. Inspect failed and missing checks. A schema-valid message can still violate timing, principal binding or disclosure rules.

If both operators are present, run the following exchange directly between their implementations. The two separate harness runs alone cannot establish that this pair works together.

1. Assign a fresh principal and synthetic query `Café Terrace`. Keep a synthetic private marker in home memory. Advertise no required context for the fixture. Use the [golden exchange](../spec/fixtures/) for shape and fresh IDs and expiry for live traffic.
2. Compare observations on both sides. Confirm the proposal contains no query or marker. Check one acceptance with empty context, one handler invocation and an exact Unicode echo. Check the result against the selected origin, offer and acceptance IDs.
3. Start a fresh delegation with `maxEtaMs = 0`. Expect a latency decline and no acceptance. If the home rejects locally before sending, record the provider decline as unobserved for that pair.

If only one operator is present, record the other side as the harness. Schedule the direct pairing separately. Revoke the disposable credentials and stop the test deployment after the session.

## Minutes 35–45 · Record the first reproducible result

Submit a [sanitized interoperability report](https://github.com/tifoden/acp-continuity/issues/new?template=interop.yml) for a working pair or the first mismatch. Review attachments manually. Omit credentials, live origins, user data, raw HTTP and internal identifiers. Use [private reporting](../SECURITY.md) for potential vulnerabilities.

| Evidence | Include |
| --- | --- |
| Provenance | UTC date, release tag, harness revision, runtime, platform, implementation names and revisions, roles, operator affiliations and shared dependencies |
| Scope | Reference run, independent role against a harness, or direct pairing. State the exact skill, effect, locale, account count and transport. |
| Reproduction | Command with placeholders, exit code, sanitized report and its SHA-256 digest. Identify passed, failed, skipped and unsupported cases. |
| Decision | First differing assertion, expected and observed behavior, relevant specification section, owner and proposed retest |

A report digest identifies the file. It cannot authenticate the submitter. The harness's `custom` label only means the caller supplied a command or origin. Even a complete pass leaves deletion, real account security, answer quality and production reliability open. The [six-client matrix](../spec/evidence/six-clients.json) records cross-language tests within one project.

## What to propose after the pilot

**Independent review.** Link reproducible evidence to [proposal 0001](../proposals/0001.md) in [Discussions](https://github.com/tifoden/acp-continuity/discussions). The [project process](../proposals/README.md) requires a public review window of at least 14 calendar days for a decision and independent home and provider approvals from two organizations for wire acceptance. A pilot participant can report incompatibility without endorsing the draft.

**A2A scope.** A2A already supports [extension activation](https://a2a-protocol.org/latest/topics/extensions/) and [messages before task creation](https://a2a-protocol.org/latest/topics/life-of-a-task/). The [A202 proposal](https://github.com/a2aproject/A2A/issues/2143) covers commercial negotiation, authority and supplier disclosure. The narrower question here is whether a home can compare bounded offers before sharing task values, authorize one provider and stop safely after an uncertain result. This adds a round trip. Measure how often a provider must decline because it cannot quote without seeing the input.

**Upstream path.** An [Independent entry](https://a2a-protocol.org/latest/topics/extensions-list/#independent-extensions) can be requested by a documentation pull request against `docs/topics/extensions-list.md` with the extension declaration, licensed spec and runnable artifacts. Listing is for discovery. For incubation, use the [discussion draft](A2A-PROPOSAL.md) to prepare an issue in `a2aproject/A2A` describing the problem, existing alternatives, technical approach and measured gaps. Ask an A2A Maintainer to review overlap and consider sponsoring an experimental repository. [A2A governance](https://a2a-protocol.org/latest/topics/extension-and-binding-governance/) reserves official status for a separate graduation decision.

**MCP distribution.** An existing host can try the [read-only MCP bridge](../integrations/consult/README.md). The [MCP Registry](https://modelcontextprotocol.io/registry/about) catalogs publicly installable or reachable MCP servers. A bridge publisher can prepare `server.json` and follow the [package ownership checks](https://modelcontextprotocol.io/registry/package-types). Keep private peer configurations and credentials local. The [ACP provider catalog](../registry/README.md) describes provider candidates under a different trust model.

Identify the profile in reports as **Agent Coordination Protocol (ACP)**, A2A extension **ACP Continuity** version `0.1`, and include the full [extension URI](../spec/fixtures/card.json). This distinguishes the profile from [AGNTCY’s Agent Coordination Protocol](https://github.com/agntcy/acp-spec), a separate specification with the same name. The initials also refer to [Agent Client Protocol](https://agentclientprotocol.com/get-started/introduction), [Agentic Commerce Protocol](https://www.agenticcommerce.dev/) and the archived [Agent Communication Protocol](https://github.com/i-am-bee/acp), which joined A2A.
