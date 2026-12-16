# Connect an existing MCP host or tool

[ReadMapping](../integrations/mcp/bridge.py) connects one audited, read-only MCP tool to one versioned ACP capability. Each direction can be deployed independently. An unchanged MCP host sees an ordinary local tool. A home agent sees an ACP peer that negotiates terms before invoking its own local MCP subprocess.

## Run both directions

From the checkout root, run the following command with [uv](https://docs.astral.sh/uv/). The first invocation needs access to Python packages. The test then uses only loopback and local pipes.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/test_bridge.py
```

The [round-trip test](../integrations/mcp/test_bridge.py) starts a real provider and two subprocesses.

```text
MCP client ──stdio──▶ gateway ──ACP over HTTP──▶ specialist ──stdio──▶ MCP tool
           ◀────────          ◀───────────────             ◀────────
```

The [fixture](../integrations/mcp/example.py) returns `Greenway Park` for `{"district":"Riverside"}` from a fixed dataset. It includes the inner MCP protocol version for verification. The test checks that version and the outer client's version independently. It also tests a hidden tool, a tool marked as mutating, unexpected input and output fields and a failed lookup.

| Tested MCP profile | Client mode in the official [Python SDK](https://py.sdk.modelcontextprotocol.io/client/) 2.3.0 | Covered methods |
| --- | --- | --- |
| [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) | `legacy` with initialization handshake | `tools/list`, `tools/call` |
| [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) | `auto` with discovery and per-request metadata | `tools/list`, `tools/call` |

These tests use the official SDK in different wire modes. The [independent v1 host](../integrations/mcp/legacy_host.py) also calls the v2 gateway in its own environment and checks the mixed-version path from 2025-11-25 through ACP to 2026-07-28.

```sh
uv run --no-project --with mcp==1.30.0 --python 3.13 python -B integrations/mcp/legacy_host.py
```

No vendor account is required. This adapter covers stdio, a single-page tool catalog, JSON object arguments and a successful final `structuredContent` object. It does not translate resources, prompts, sampling, roots, multi-round input, remote MCP authentication, streaming, tasks, or write operations.

## Try an existing MCP host

Register this stdio command in your MCP host. Set the working directory to the checkout root or replace the script path with an absolute path.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/example.py demo
```

Call `find_place` with the sample input. Demo mode starts the specialist on an ephemeral loopback port, generates a local credential in memory, and shuts down with the host.

To connect a compatible external specialist instead, change the last argument to `gateway`. Supply a trusted HTTPS `ACP_ORIGIN` and the associated `ACP_TOKEN` through the host's secret manager. Leave `ACP_ALLOW_LOOPBACK` unset outside local tests. The example serves one local user. For multiple users, bind each host to its own authenticated principal and provider grants.

## Use your own mapping

Place the adapter on the Python import path with the ACP package and install `mcp==2.3.0`. Replace the two local models and the mapping in `example.py` with the fields, locale and capability you have agreed on. The tool and ACP input and output keys must match. Keep both schemas closed and bounded, including nested objects.

* To publish an existing MCP tool, give `mapping.as_skill(StdioServerParameters(...))` to the provider. Configure the executable and arguments locally. Each invocation starts a fresh child with a 10-second operation timeout plus SDK shutdown time. The synchronous ACP handler ignores the context dictionary. The tool must advertise `readOnlyHint: true` without a conflicting destructive hint. Treat [tool annotations](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) as advisory. Audit the tool and its connectors independently and verify that it can meet the advertised zero-price, zero-retention terms.
* To serve a specialist to an MCP host, call `mapping.serve_mcp(router)`. The router selects from configured origins. The gateway supplies empty memory and the SDK's read-only, free, zero-retention policy. It forwards only validated arguments. It returns the validated result as structured content and an equivalent JSON text block for hosts that render text.

The gateway keeps ACP credentials, task identifiers and routing details out of tool results. It converts failures to generic messages. Reject unexpected fields and treat strings in allowed fields as untrusted data. Constrain subprocess filesystem, network, credentials and logging separately. The SDK's filtered environment alone cannot isolate a process. Closing the MCP pipe does not guarantee cancellation of delegated work. Do not map a gateway back to the same provider skill.
