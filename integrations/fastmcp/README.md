# FastMCP host for the specialist bridge

Run a [FastMCP client](https://gofastmcp.com/docs/clients/client) against the existing [`ask_specialist` bridge](../consult/README.md). FastMCP starts the unchanged bridge in a separate process over stdio. The bridge uses ACP Continuity to negotiate with three disposable providers on loopback.

This is a self-test by the ACP Continuity project. It uses the public [FastMCP 4.2.10 distribution](https://pypi.org/project/fastmcp/4.2.10/). We make no claim of independent verification or endorsement by Prefect or the FastMCP maintainers.

## Run it

From the repository root with [uv](https://docs.astral.sh/uv/) installed, run

```sh
uv run --script integrations/fastmcp/check.py
```

The [script](check.py) uses PEP 723 metadata to select Python 3.13 and pin `fastmcp==4.2.10`, `mcp==2.3.0` and `mcp-types==2.3.0`. The first run may download Python and dependencies. The test itself uses synthetic questions, random short-lived test credentials and local HTTP servers. It needs no external provider, model or account.

## Observed results

```text
FastMCP 4.2.10 • mcp 2.3.0 • stdio
PASS  auto MCP 2026-07-28 • places → map • 3 refusals • handler calls guide/map/premium = 0/1/0
PASS  legacy MCP 2025-11-25 • places → map • 3 refusals • handler calls guide/map/premium = 0/1/0
```

The client reads `client.protocol_version` after each connection and fails if it differs from the recorded value. These dates describe MCP between the host and bridge. The provider side uses the [ACP Continuity 0.1 wire draft](../../spec/PROTOCOL.md) in both runs.

Each mode starts a fresh bridge and checks that it advertises one read-only tool with two allowed domains. The following calls exercise that tool.

| Request | MCP result | Provider observation |
| --- | --- | --- |
| Unknown domain | Tool error | No proposal or acceptance |
| Extra `memory` argument | Tool error | No proposal or acceptance |
| `research` with a paid-only provider | No eligible specialist | `premium` sees a proposal with a zero budget. It receives no question. |
| `places` with two free providers | Structured answer and matching JSON text | Both receive proposals. Only `map` receives the question, once, with empty context. |

The fixture gives `map` a 200 ms estimate and `guide` an 800 ms estimate. All other quoted terms match. These estimates determine selection and do not measure actual latency.

## Reuse the client pattern

Inside the connected FastMCP client context, use `raise_on_error=False` to inspect a refused tool call explicitly.

```python
result = await client.call_tool(
    "ask_specialist",
    {"domain": "places", "question": "Where can I walk in Riverside?"},
    raise_on_error=False,
)
if result.is_error:
    raise RuntimeError("Specialist request failed")
answer = result.structured_content
```

Review the entire question before sending it and validate returned content before display. Never retry an uncertain delivery automatically. For real services follow the [operator configuration](../consult/README.md#connect-approved-services) and remove the test-only `--allow-loopback` flag.

The check covers the direct Python client and stdio transport. FastMCP and the bridge share the pinned MCP SDK dependency. A FastMCP proxy, remote transport, third-party providers, production credentials and provider compliance with retention promises remain untested.
