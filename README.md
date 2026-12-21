# ACP Continuity

<a name="acp"></a>

**ACP Continuity** is the Agent Coordination Protocol (ACP), an independent A2A extension for delegating work across AI services. It lets a home agent ask what a service needs, what it will charge and how long it will keep data before sharing a task. The home chooses one offer per step and keeps the conversation.

[Website](https://tifoden.github.io/acp-continuity/) · [Quickstart](https://tifoden.github.io/acp-continuity/docs/) · [Playground](https://tifoden.github.io/acp-continuity/playground/) · [Specification](spec/PROTOCOL.md) · [OpenAPI](spec/openapi.json) · [Interoperability kit](spec/README.md) · [Apache-2.0](LICENSE)

## Already running MCP or A2A?

[Run ACP Router](integrations/router/local/README.md) with existing MCP settings or Docker. [Install from npm](https://www.npmjs.com/package/acp-continuity-router/v/0.5.0), [download the release archive](https://github.com/tifoden/acp-continuity/releases/tag/router-v0.5.0) and [inspect the three-service comparison](integrations/router/local/RESULTS.md). The wire profile is unchanged.

[Connect an existing agent](site/guides/bridge.md) with no server edits. Use MCP stdio, Streamable HTTP or A2A 1.0 HTTP+JSON for reads, individually approved actions and resumable Tasks. The npm CLI runs entirely on Node.js 22.13+ and includes a standalone MCP example. The bridge negotiates terms before calling the selected endpoint. Run `make bridge-check` for real local transports and disclosure checks. [Read the timed integration trials](docs/BRIDGE-TRIALS.md).

## One request, several agents

“Check the project repository and the latest public post. Give me one briefing.”

In a project run, the home selected two connected agents by capability. It sent the repository identifier to one and the public account handle to the other in parallel. It retrieved both results and delivered one answer in the original conversation. In an [offline trial](integrations/router/SIGNED.md#observed-offline-run), the combined reply was timestamped before either desktop app reopened. This exercised the router and existing connectors. Native protocol interoperability is tested [separately](spec/README.md).

| Layer | Responsibility |
| --- | --- |
| [Wire profile](spec/PROTOCOL.md) | Exchange comparable, expiring offers over A2A. Only the selected peer receives the approved input. |
| [Router](integrations/router/FEDERATION.md) | Match grants, enforce policy, separate inputs and dispatch independent requests. |
| [Host runtime](integrations/router/WORKFLOWS.md) | Resolve dependencies, prepare actions for individual approval, recover status and collect outputs for the original thread. |

## Optional extensions

[Workflow, delegation policy, execution receipt, delivery and negotiation](spec/extensions/README.md) define an opt-in binding alongside the 0.1 profile. A home can compare offers, send a signed grant to one peer and recover a verifiable result without running ACP Router. [Download the specification packet](https://tifoden.github.io/acp-continuity/wire/acp-extensions-v1.zip) or [test an implementation](experiments/extensions/README.md).

[Integrate signed SDK and MCP routes](integrations/router/SIGNED.md) · [Download the implementation and test kit](https://tifoden.github.io/acp-continuity/wire/acp-interop-v1.zip) · [Compare routing paths](integrations/router/comparison.json)

[Return a verified result to the original conversation](spec/extensions/return.md) with signed push or recovery by grant ID. Run `make signed-check` for a cross-language callback, offline inbox recovery and public-key audit.

## One delegation on the wire

You ask for a quiet café near your hotel. Your agent asks two services for offers, sharing the requested skill and time limit. The local guide needs your district. The city index also requests your phone number. If you allow only the district, your agent sends the question and district to the local guide.

```text
Home agent                  Local guide           City index
    ├── propose ─────────────────►│                     │
    ├── propose ───────────────────────────────────────►│
    │◄── offer (district) ────────┤                     │
    │◄── offer (district + phone) ──────────────────────┤
    ├── accept (task + district)─►│                     │
    │◄── result ──────────────────┤                     │
```

[Try a public request in your browser](https://tifoden.github.io/acp-continuity/docs/connect/#try-a-public-request) to inspect discovery, the offer and the exact disclosure. The adapters are examples. Any service can implement the profile.

[Connect to Poppy companies](integrations/router/POPPY.md) with a signed session, a scoped browser and resumable conversation events. The Node adapter includes an opt-in external round trip.

## Run in one minute

Open the [browser playground](https://tifoden.github.io/acp-continuity/playground/) or run the example locally with Python 3.11+.

```sh
git clone https://github.com/tifoden/acp-continuity.git
cd acp-continuity
python3 -B examples/lab/server.py --open
```

Turn district sharing off and inspect what each provider received. Turn it back on and select the faster offer to see how the route changes. The three providers run locally and use sample places and prices. No account, model key or payment is required. Press Ctrl+C to stop the server.

For a command-line example, try a lookup or a two-step handoff.

```sh
python3 -B examples/answer.py
python3 -B examples/handoff.py --interactive
```

The handoff asks one service to find a place to walk. With your approval, a second service saves the place to an in-memory notebook. Each service has its own credential.

Read the developer guides in [English](https://tifoden.github.io/acp-continuity/docs/), [한국어](https://tifoden.github.io/acp-continuity/ko/docs/), [日本語](https://tifoden.github.io/acp-continuity/ja/docs/) or [简体中文](https://tifoden.github.io/acp-continuity/zh-hans/docs/). The [English specification](spec/PROTOCOL.md) is authoritative.

## Evaluate the developer preview

The [wire specification](spec/PROTOCOL.md) is an independent A2A 1.0 extension draft, version 0.1. The [developer preview](https://github.com/tifoden/acp-continuity/releases/tag/v0.4.0-draft.1) is `v0.4.0-draft.1`. See [what has been verified](#what-has-been-verified) for the scope of the published results.

1. [Choose an SDK](https://tifoden.github.io/acp-continuity/sdks/) for Python, TypeScript, Go, Rust, Java or Swift. Python and TypeScript also implement providers. Install from [npm](https://www.npmjs.com/package/acp-continuity-client/v/0.4.0-draft.2) or [PyPI](https://pypi.org/project/acp-continuity/0.4.0a1/). The [bridge release](https://github.com/tifoden/acp-continuity/releases/tag/v0.4.0-draft.1) includes a Python wheel, npm archive and checksums. See [signed delegation and cloud key rotation](integrations/router/SIGNED.md).
2. Follow the [45-minute pilot](docs/PILOT.md) to test your own implementation. [Inspect JSON messages and reports locally](https://tifoden.github.io/acp-continuity/interop/). Compare results with the [12 project-maintained pairings](spec/evidence/six-clients.json). The reference runs use synthetic input.
3. [Search the registry](https://tifoden.github.io/acp-continuity/registry/), [submit a provider with domain proof](registry/README.md) or [try account linking with OAuth](integrations/oauth/README.md). You control which origins and credentials your home agent can use.
4. [Propose a change](https://tifoden.github.io/acp-continuity/process/) and [review the decision rules](proposals/README.md).

## Integrate

Download [prebuilt Python and Node.js packages](https://github.com/tifoden/acp-continuity/releases) or build from source. See [the developer site guide](site/README.md) to preview documentation changes.

| Starting point | Path |
| --- | --- |
| Python home or specialist | Install this checkout with `python3 -m pip install .` in a virtual environment. No runtime dependencies. See [Python SDK](docs/PYTHON.md). |
| Node.js 22+ home or read-only specialist | Build or install the [TypeScript SDK](sdk/typescript/README.md). |
| A bot with a native read-only answer API | Bind [the shared question contract](docs/CONTRACTS.md) to a local function. |
| Route from an existing chat | [Connect a provider directly](integrations/router/DIRECT.md) or [set up a private router](integrations/router/README.md) for a bot that needs to collect requests. |
| Multiple MCP clients you control | [Run ACP Connect](integrations/connect/README.md) to review a question, approve delivery to one client and retrieve the answer. [Try the local demo](https://tifoden.github.io/acp-continuity/docs/connect/). |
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

## Test the published packages together

From a clone of this repository, use Python 3.11+, Node.js 22+, npm and a POSIX shell. The [example](examples/installed.py) runs a Node.js home and a Python provider over loopback. The first request lacks permission to share a district. The second grants just that field. The test checks the actual handler input and the execution count.

```sh
example="$PWD/examples/installed.py"
(
  cd "$(mktemp -d)" || exit 1
  python3 -m venv .venv &&
  .venv/bin/python -m pip install acp-continuity==0.4.0a1 &&
  npm install --ignore-scripts --no-audit --no-fund acp-continuity-client@0.4.0-draft.2 &&
  .venv/bin/python -I "$example"
)
```

## Control negotiation and recover a write

The current source adds [time budgets and first acceptable selection](spec/ROUTING.md) in Python and TypeScript. Python providers can [guard business operations across offers](spec/OPERATIONS.md) using a shared SQLite file. The [contract example](examples/contracts/) validates both sides of a lookup and discloses a coarse workload range only with consent. These are optional implementation choices. The published 0.1 wire format stays unchanged.

## Try a first deployment

Run `make pilot` with uv and Python 3.11+. It starts an MCP host, invokes one specialist tool, compares ACP offers and calls a plain HTTP bot. All endpoints and credentials are temporary. Replace the trusted [HTTP mapping](integrations/http/README.md) and [peer directory](integrations/consult/README.md) to evaluate your own authorized services. No MCP host or native bot code changes are required for compatible endpoints.

Building from scratch? Start with the [minimum implementation guide](spec/BASELINE.md). Read the [release notes](CHANGELOG.md), [governance rules](GOVERNANCE.md) and [A2A discussion draft](docs/A2A-PROPOSAL.md). These proposals have not been submitted to a standards body.

## What is automatic

1. A home application selects a versioned capability and a pool of linked, trusted accounts. It owns intent classification, voice, memory, credentials and workflow budgets.
2. The SDK fetches public A2A cards in parallel, matches the exact contract and negotiates locale, effect, cost, retention and estimated latency. Proposal metadata is visible to candidates.
3. The home rejects excess context requirements and ranks remaining offers by disclosure count, price, retention, latency and configured order. It filters remembered context. **The explicit input object goes to the winner in full.**
4. Writes require a local approval callback and a provider-side grant. A one-use offer is consumed atomically. The home verifies the returned terms. Applications validate domain output and choose any next step.

Discovery is limited to services you configure and authorize. Each provider needs to implement the profile or expose an authorized adapter. The host handles sign-in and intent recognition. Payment settlement, background task streams and verification of remote deletion are outside this profile. Model quality depends on the provider.

## Protocol and router

The wire profile standardizes what independent parties disclose before selection and how an acceptance binds one caller, provider and set of terms. The [router](integrations/router/FEDERATION.md) also supports direct connections to services that already have permission. A direct integration can be useful on its own. Only an observed ACP exchange counts as wire interoperability.

For example, ask a development agent for repository status and a social agent about a public release. Each receives its own approved subject. The home can combine their results without sending repository contents to the social agent. A provider must have an authorized way to receive and execute requests.

## Why this profile

[A2A](https://a2a-protocol.org/latest/specification/) supplies agent cards and message transport. [MCP](https://modelcontextprotocol.io/specification/2026-07-28) connects hosts and tools. ACP lets a provider quote a price, estimate response time and request context before seeing the question. Each offer is bound to its caller and can be redeemed once.

Use **ACP Continuity** for the project and the [A2A profile](spec/PROTOCOL.md). Use **Agent Coordination Protocol (ACP)** on first reference to the protocol and **ACP** thereafter. Match the [agent card](spec/fixtures/card.json) by extension URI `urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9` and version `0.1`. The Python package `acp-continuity`, npm package `acp-continuity-client` and skill identifiers remain unchanged.

[AGNTCY’s Agent Connect Protocol](https://github.com/agntcy/acp-spec) is a separate specification. Other uses of ACP include the [Agent Communication Protocol](https://research.ibm.com/projects/agent-communication-protocol) and [Agent Client Protocol](https://zed.dev/acp). This project is independent of those efforts.

## What has been verified?

The [reference matrix](spec/evidence/six-clients.json) covers 12 pairings of six clients and two providers maintained by this project. The registry includes three simulated services. We ran these checks ourselves. Independent vendor pairings and an external audit remain open. [Review the results and package hashes](docs/TRUST.md) or [join the open pilot](https://github.com/tifoden/acp-continuity/discussions/1) with the maintainer, [@tifoden](https://github.com/tifoden).

**Implementing from the specification.** [Download the specification-only packet](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip) and its [SHA-256](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256). In separate sessions, two AI agents built a Ruby home and a Go provider from public documents. The first exchange worked. Additional checks exposed two client errors. A third agent used the clarified packet to build a Python home that passed both checks on its first run. The [implementation record](experiments/spec-only/README.md) includes the original results, corrections and scope of the retest.

We also ran these integrations locally without live vendor accounts.

| Integration | Observation | What remains open |
| --- | --- | --- |
| [Google ADK 2.16.1](integrations/adk/README.md) | In four mock HTTP requests, only the two using `service_parameters` sent the expected extension header. | Authenticated provider behavior and further transports |
| [FastMCP 4.2.10](integrations/fastmcp/README.md) | A stdio client called one specialist and exercised three refusal paths under each of two MCP versions. | Proxies and independently operated services |
| [Microsoft Agent Framework .NET](integrations/dotnet/README.md) | Four local HTTP requests produced two direct replies, two refusals, one lookup and no task saves. Our code binds the caller and consumes the offer. | Offer-specific errors and full provider conformance |

## Verify or contribute

```sh
make test
make check
```

`make test` uses Python alone. `make check` adds npm, Node.js 22+, [uv](https://docs.astral.sh/uv/), optional official SDKs, OpenAPI checks and the cross-language test. It installs locked Node development dependencies and isolated Python test dependencies. See [verification results](docs/VERIFICATION.md) and [how to propose a contract](docs/CONTRACTS.md). No package registry publication is required.
