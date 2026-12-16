# One MCP host, multiple specialist services

Connect an existing stdio MCP host to compatible [ACP Continuity](../../README.md) providers without writing a router or changing the host. The host sees one tool, `ask_specialist(domain, question)`. A local configuration file determines which providers may bid in each domain. The host never supplies an endpoint or credential in a tool call.

## Try three local providers

Run this from the repository root with [uv](https://docs.astral.sh/uv/). The first run downloads Python dependencies. The test uses the [official MCP SDK](https://py.sdk.modelcontextprotocol.io/client/) over stdio and the real ACP router over loopback.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/consult/test_consult.py
```

Register the following server in a host that accepts `mcpServers` entries. Replace the absolute script path and use the absolute path to `uv` if needed. Hosts with other configuration formats can use the same command and arguments in their stdio settings.

```json
{
  "mcpServers": {
    "consult": {
      "command": "uv",
      "args": [
        "run", "--no-project", "--with", "mcp==2.3.0", "--python", "3.13",
        "python", "-B", "/absolute/path/acp-continuity/integrations/consult/server.py", "--demo"
      ]
    }
  }
}
```

After connecting, try the following tool arguments.

```json
{"domain":"places","question":"Where can I take a walk in Riverside?"}
```

The demo starts three independent HTTP providers with fixed answers. Two providers compete in `places`. Their cost and privacy terms match, so `map` wins with a lower estimated latency. Only `map` gets the question. The tool returns the following object in both structured content and a JSON text block.

```json
{
  "domain": "places",
  "provider": "map",
  "text": "Try the trail through Greenway Park in Riverside.",
  "sources": []
}
```

Try `{"domain":"coding","question":"How do I run the built-in Python test runner?"}` to reach the separate `dev` pool. The demo needs no provider account or external model.

## Connect approved services

1. Ask each provider for its ACP Continuity HTTPS origin, supported locale and a distinct per-user credential scoped to the read-only `acp.continuity.answer.v1` capability. The provider must already implement this [answer contract](../../src/acp_continuity/answer.py). Confirm that its own connectors and logging meet the terms.
2. Copy [peers.example.json](peers.example.json) to an operator-controlled file outside the checkout. Replace every placeholder origin. Use a canonical HTTPS origin without a path, query or trailing slash. Keep the file and adapter code out of model-writable directories. Anyone who can edit an origin can redirect its credential.
3. Bind a separate secret environment variable to each alias, using the prefix `ACP_CONSULT_TOKEN_` and the uppercase alias. The sample uses `ACP_CONSULT_TOKEN_MAP`, `ACP_CONSULT_TOKEN_GUIDE` and `ACP_CONSULT_TOKEN_DEV`. Inject these via the host's secret manager into the adapter process. Keep them out of prompts, source files, configuration files and command-line arguments.
4. For a deployed host, provision a dedicated Python environment with the reviewed dependency `mcp==2.3.0` ahead of time. Use the following command and arguments in the host's server entry. Restart the adapter after changing providers or rotating credentials.

```json
{
  "command": "/absolute/path/venv/bin/python",
  "args": [
    "-B", "/absolute/path/acp-continuity/integrations/consult/server.py",
    "--config", "/absolute/path/peers.json"
  ]
}
```

One file has exactly `locale` and `peers`. Each of 1–32 entries has exactly `domain`, `alias` and `origin`. Aliases and domains match `[a-z][a-z0-9_]{0,31}`. Aliases, credentials and origins must each be unique. Repeating a domain creates a pool. Domain names become an enum in the MCP tool schema. Unknown domains, extra input fields, blank questions and questions over 4,000 characters are rejected. Only local integration tests should use `--allow-loopback` to enable HTTP on loopback.

## Data and authority

* Every candidate in the selected pool may receive discovery and negotiation requests with the capability, locale, budget and its own account authorization. The question goes to a single selected provider after negotiation. The adapter supplies no transcript, memory fields, filesystem roots, payment authority or write access.
* Each provider must offer a free read with zero retention, no required context and estimated latency at most 30 seconds. These are provider commitments. The home host cannot establish actual deletion or read-only behavior from a quote alone.
* Review the outgoing question in the host before approval. A model could copy sensitive information into the question itself. The adapter rejects literal configured tokens in the question or response, but cannot detect arbitrary secrets, paraphrases or encoded data. Isolate credentials, tool access and outbound traffic per user.
* Show the returned alias beside attributed answers. Treat text and source URLs as untrusted content. The adapter does not open links. An unconfirmed delivery may have reached a provider. Do not automatically retry it or fall back to a second service.
