# ACP Continuity

**Agent Continuity Protocol · 0.1 wire draft · 0.2.0 developer preview**
[Website](https://tifoden.github.io/acp-continuity/) · [Documentation](https://tifoden.github.io/acp-continuity/docs/) · [Playground](https://tifoden.github.io/acp-continuity/playground/) · [Protocol](spec/PROTOCOL.md) · [OpenAPI](spec/openapi.json) · [Interoperability kit](spec/README.md) · [Apache-2.0](LICENSE)

Read the developer guides in [English](https://tifoden.github.io/acp-continuity/docs/), [한국어](https://tifoden.github.io/acp-continuity/ko/docs/), [日本語](https://tifoden.github.io/acp-continuity/ja/docs/) or [简体中文](https://tifoden.github.io/acp-continuity/zh-hans/docs/). The [English specification](spec/PROTOCOL.md) is authoritative.

Keep one conversation at home. Let separately operated agents offer their own capabilities. Compare terms before exposing the question, send only the necessary context to one selected provider and bring a structured result back to the home agent.

A local map assistant might need a district. A competing provider might also demand a phone number. A notes service needs neither to save the chosen place. This draft gives the home a way to ask all three what they support, reject unnecessary disclosures and ask the user before writing.

```text
Home agent                Map service           Local guide
    ├── propose ───────────────►│                     │
    ├── propose ─────────────────────────────────────►│
    │◄── offer (district) ──────┤                     │
    │◄── offer (district + email) ────────────────────┤
    │   local policy allows the district only         │
    ├── accept (task + district)►                     │
    │◄── result ────────────────┤                     │
```

## What has been verified?

**Independent draft maintained by [@tifoden](https://github.com/tifoden).** Our six clients and two providers all come from this project. The registry ships three simulations. We have no independent vendor pairing or third-party audit to report. [Inspect the evidence and verify package hashes](docs/TRUST.md) or [bring your own implementation to the open pilot](https://github.com/tifoden/acp-continuity/discussions/1).

**Can you implement this without an SDK?** [Download the specification-only packet](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip) with [SHA-256](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256). Two AI agents in separate sessions built a Ruby home and a Go provider from public documents. Their first versions communicated, but additional checks uncovered two client errors. A third agent implemented a Python home from the clarified packet and passed both checks on its first run. [Inspect the original failures, updated tests and limitations](experiments/spec-only/README.md). All three implementations are project-run test programs.

Three additional project-run experiments are available on this branch. They run without live vendor accounts.

| Integration | Observation | What remains open |
| --- | --- | --- |
| [Google ADK 2.16.1](integrations/adk/README.md) | In four mock HTTP requests, only the two using `service_parameters` sent the expected extension header. | Authenticated provider behavior and further transports |
| [FastMCP 4.2.10](integrations/fastmcp/README.md) | A stdio client called one specialist and exercised three refusal paths under each of two MCP versions. | Proxies and independently operated services |
| [Microsoft Agent Framework .NET](integrations/dotnet/README.md) | Four local HTTP requests produced two direct replies, two refusals, one lookup and no task saves. Our code binds the caller and consumes the offer. | Offer-specific errors and full provider conformance |

## Evaluate the developer preview

1. [Choose an SDK](https://tifoden.github.io/acp-continuity/sdks/) for Python, TypeScript, Go, Rust, Java or Swift. Python and TypeScript also implement providers. Install from [npm](https://www.npmjs.com/package/acp-continuity-client/v/0.2.0-draft.1) or [PyPI](https://pypi.org/project/acp-continuity/0.2.0a1/). Download the Python wheel, npm archive, Java JAR and checksums from the [tagged release](https://github.com/tifoden/acp-continuity/releases/tag/v0.2.0-draft.1).
2. Follow the [45-minute pilot](docs/PILOT.md) to test your own implementation. [Inspect JSON messages and reports locally](https://tifoden.github.io/acp-continuity/interop/). Compare results with the [12 project-maintained pairings](spec/evidence/six-clients.json). These are reference results with synthetic input. Independent deployments remain open.
3. [Search the registry](https://tifoden.github.io/acp-continuity/registry/), [submit a provider with domain proof](registry/README.md) or [try account linking with OAuth](integrations/oauth/README.md). You control which origins and credentials your home agent can use.
4. [Propose a change](https://tifoden.github.io/acp-continuity/process/) and [review the decision rules](proposals/README.md). The wire profile is an independent A2A extension draft.

## Test the published packages together

From a clone of this repository, use Python 3.11+, Node.js 22+, npm and a POSIX shell. The [example](examples/installed.py) runs a Node.js home and a Python provider over loopback. The first request lacks permission to share a district. The second grants just that field. The test checks the actual handler input and the execution count.

```sh
example="$PWD/examples/installed.py"
(
  cd "$(mktemp -d)" || exit 1
  python3 -m venv .venv &&
  .venv/bin/python -m pip install acp-continuity==0.2.0a1 &&
  npm install --ignore-scripts --no-audit --no-fund acp-continuity-client@0.2.0-draft.1 &&
  .venv/bin/python -I "$example"
)
```

## Run in one minute

Python 3.11+ is enough for the examples. Clone the repository and start a local negotiation lab.

```sh
git clone https://github.com/tifoden/acp-continuity.git
cd acp-continuity
python3 -B examples/lab/server.py --open
```

The lab starts three local HTTP providers per request. Disable district sharing or select the faster paid quote and inspect the received messages. The records, delays and prices are illustrative. No network accounts, model keys or actual charges are involved. Ctrl+C stops the lab.

```sh
python3 -B examples/answer.py
python3 -B examples/handoff.py --interactive
```

The second example delegates a search and then asks permission to save the validated place through a different provider. It uses two independent credentials and an in-memory notebook.

## Try a first deployment

Run `make pilot` with uv and Python 3.11+. It starts an MCP host, invokes one specialist tool, compares ACP offers and calls a plain HTTP bot. All endpoints and credentials are temporary. Replace the trusted [HTTP mapping](integrations/http/README.md) and [peer directory](integrations/consult/README.md) to evaluate your own authorized services. No MCP host or native bot code changes are required for compatible endpoints.

Building from scratch? Start with the [minimum implementation guide](spec/BASELINE.md). Read the [release notes](CHANGELOG.md), [governance rules](GOVERNANCE.md) and [A2A discussion draft](docs/A2A-PROPOSAL.md). These proposals have not been submitted to a standards body.

## Integrate

Download [prebuilt Python and Node.js packages](https://github.com/tifoden/acp-continuity/releases) or build from source. See [the developer site guide](site/README.md) to preview documentation changes.

| Starting point | Path |
| --- | --- |
| Python home or specialist | Install this checkout with `python3 -m pip install .` in a virtual environment. No runtime dependencies. See [Python SDK](docs/PYTHON.md). |
| Node.js 22+ home or read-only specialist | Build or install the [TypeScript SDK](sdk/typescript/README.md). |
| A bot with a native read-only answer API | Bind [the shared question contract](docs/CONTRACTS.md) to a local function. |
| An existing MCP host or server | Use the [two-way stdio bridge](docs/MCP.md) for explicitly mapped read-only tools. |
| An existing A2A implementation | See the [official SDK client example](integrations/a2a/README.md). |
| Any other runtime | Implement the [direct-message profile](spec/PROTOCOL.md) and run the [independent conformance probe](spec/README.md). |
| Hosting a provider | Read [deployment boundaries](docs/DEPLOYMENT.md) before connecting real users. |

## Smallest complete Python exchange

```python
import secrets
from acp_continuity import Peer, Provider, Router, Skill, serve

key = secrets.token_urlsafe(32)
skill = Skill("org.example.lookup.v1", "Test lookup",
              lambda data, context: {"value": data["query"]})
with serve(Provider("Example", [skill], {key: "owner"})) as origin:
    home = Router([Peer(origin, key)], allow_loopback=True)
    print(home.discover())
    reply = home.delegate(skill.id, {"query": "Cedar Park"})
    print(reply.output["value"])
```

## What is automatic

1. A home application selects a versioned capability and a pool of linked, trusted accounts. It owns intent classification, voice, memory, credentials and workflow budgets.
2. The SDK fetches public A2A cards in parallel, matches the exact contract and negotiates locale, effect, cost, retention and estimated latency. Proposal metadata is visible to candidates.
3. The home rejects excess context requirements and ranks remaining offers by disclosure count, price, retention, latency and configured order. It filters remembered context. **The explicit input object goes to the winner in full.**
4. Writes require a local approval callback and a provider-side grant. A one-use offer is consumed atomically. The home verifies the returned terms. Applications validate domain output and choose any next step.

There is no open internet scan, automatic vendor sign-in, general intent model, central broker, settlement system, background task stream or verified remote deletion. A provider must support the profile or have an authorized adapter. The SDK does not equalize model quality. This release makes no integration claim for any named consumer service.

## Why this profile

[A2A](https://a2a-protocol.org/latest/specification/) supplies cards and message transport. [MCP](https://modelcontextprotocol.io/specification/2026-07-28) connects hosts and tools. This draft adds a specific pre-disclosure negotiation and one-use execution contract that keeps the home responsible for continuity. Its URI identifies the draft independently of its provisional name. IBM's [Agent Communication Protocol](https://research.ibm.com/projects/agent-communication-protocol) joined A2A. Zed's [Agent Client Protocol](https://zed.dev/acp) serves editors. Other projects have also used [Agent Continuity Protocol](https://github.com/suhitanantula/acp-toolkit). This proposal has no affiliation with them or official standards-body status.

## Verify or contribute

```sh
make test
make check
```

`make test` uses Python alone. `make check` adds npm, Node.js 22+, [uv](https://docs.astral.sh/uv/), optional official SDKs, OpenAPI checks and the cross-language test. It installs locked Node development dependencies and isolated Python test dependencies. See [verification results](docs/VERIFICATION.md) and [how to propose a contract](docs/CONTRACTS.md). No package registry publication is required.
