# Contributing to ACP Continuity

The most useful interoperability report shows what crossed a boundary between two implementations. A small example of a valid message rejected by one side, or an extra field disclosed by the other, can settle a design question. Use synthetic data. For a possible vulnerability, follow the [private reporting process](SECURITY.md).

## Choose a starting point

| Goal | First step |
| --- | --- |
| Implement a home agent or provider | Follow the [baseline](spec/BASELINE.md). Run the [home harness](spec/home/README.md) or the [provider probe](spec/README.md) against a disposable environment. |
| Connect a new service | Review the [answer contract](docs/CONTRACTS.md) and [HTTP adapter](integrations/http/README.md). Keep vendor-specific account and routing decisions local. |
| Fix an SDK bug | Add a failing test to [Python](tests/) or [TypeScript](sdk/typescript/test/). Check the same behavior in the other SDK when the change affects shared semantics. |
| Propose a protocol change | Open a proposal describing one concrete workflow. Identify the part of the [wire specification](spec/PROTOCOL.md) that prevents it. Follow the [change process](GOVERNANCE.md). |

Use the repository's issue forms for interoperability reports, bugs and proposals. Small documentation fixes can go straight to a pull request. Describe how to reproduce a result without a private service or account.

## Reproduce the checks

Run commands at the repository root. The Python core runs on Python 3.11 or later. The TypeScript SDK requires Node.js 22 or later and npm. The full suite also uses Make and [uv](https://docs.astral.sh/uv/) with Python 3.13. The first run fetches tool dependencies. Tests use temporary local services and disposable credentials.

| Command | Coverage |
| --- | --- |
| `make test` | Python unit tests and two runnable examples |
| `make typescript` | Clean npm install, compilation, Node tests and TypeScript-to-Python delegation |
| `make interop` | Wire fixtures, HTTP probe, OpenAPI validation and official A2A and MCP SDK checks |
| `make matrix` | TypeScript suite, both home harnesses and all four home/provider pairings |
| `make pilot` | MCP gateway and HTTP adapter with three local services |
| `make check` | All of the above |

The [CI workflow](.github/workflows/ci.yml) checks both SDKs on Python 3.11 and Node.js 22. It runs the full suite on Python 3.13 and Node.js 24. A local run of `make lab` opens the interactive delegation example.

## Prepare a pull request

1. Keep each change focused on one observable behavior. Include the command that reproduces the issue and the expected result. State which checks you ran and which you skipped.
2. For wire changes, include a before-and-after exchange, a refusal case, matching schemas and fixtures, and the impact on both roles. Explain which fields leave the home, when credentials are used, what can incur cost and what happens if delivery is uncertain.
3. Identify behavior that older implementations would reject. Wire version `0.1` uses closed operation payloads. An incompatible extension needs a distinct identifier. A change in the meaning or effect of a skill needs a new major skill ID.
4. Review examples, logs and screenshots for private material. Keep generated dependencies, local configurations and build outputs out of the change. Include only sanitized verification evidence that another implementer can reproduce.

The [Apache 2.0 license](LICENSE) covers the code, specification and fixtures. Include attribution and compatible terms for third-party material. A successful test describes the version, role and conditions tested. It does not certify a service or establish endorsement.
