# Add ACP to an existing agent

Wrap a single read-only MCP tool or an A2A specialist without editing its server. The bridge negotiates an ACP 0.1 offer over loopback HTTP, then sends the question only to the accepted specialist. You need Python 3.11+, Git and uv. Use a new directory.

## Install

This preview is pinned to a Git commit. The published 0.3.0a1 wheel predates this command.

```sh
uv venv --python 3.13
uv pip install 'acp-continuity[mcp] @ git+https://github.com/tifoden/acp-continuity.git@f11ab924d9cf3f0360356bbe399f2e4703e88aab'
. .venv/bin/activate
```

Choose one path. Only use a trusted, isolated upstream already restricted to reads. The examples assume no charge and zero retention. Set `--retention` to the actual maximum seconds and `--price` to the price in micros. Stop if you cannot establish these terms. The bridge cannot enforce the upstream's declarations.

For A2A alone, remove `[mcp]` from the install line. The core has no runtime dependencies. Keep the bridge environment separate from your existing server.

## MCP stdio

Use the tool name and the command you normally use to launch your existing MCP server. Put the command last, after a literal double dash.

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

For the [sample server](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py), expect `24 available`. One string argument is inferred. For multiple properties select one with `--argument item`. Other properties must be optional. A single text block or single string result works automatically. For a structured result with several fields, select one with `--field title`. Add these flags before the double dash. The bridge rejects explicit write or destructive hints. Hints alone cannot establish safety.

The bridge client uses MCP SDK 2.3.0. Run an older FastMCP server with its original interpreter. Keep the server source unchanged.

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --legacy --field title -- /path/to/server/.venv/bin/python server.py
```

## MCP Streamable HTTP

Point to the exact endpoint. No subprocess is launched. Set `ACP_UPSTREAM_TOKEN` only for an upstream that needs a bearer token. Redirects to a different URL are rejected.

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --field title --mcp-url https://agent.example/mcp
```

## A2A HTTP+JSON

Pass your A2A 1.0 interface base URL. The bridge appends `/message:send` unless already present. Use HTTPS except for literal loopback. Set `ACP_UPSTREAM_TOKEN` if the agent requires a bearer token.

```sh
acp-bridge --read-only --retention 0 --check north --a2a http://127.0.0.1:8011/desk
```

The POST sends `A2A-Version: 1.0` with `Content-Type` and `Accept` set to `application/a2a+json`. Both `application/a2a+json` and `application/json` are accepted on the response. Example response body

```json
{"message":{"role":"ROLE_AGENT","messageId":"reply-123","parts":[{"text":"Open until 18:00"}]}}
```

The [sample server](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py) runs with `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` in another terminal. Expect `Open until 18:00`. This binding accepts one direct agent message containing one text part. Tasks, streaming and JSON-RPC require another adapter.

## Keep it running

Use the same command without `--check QUESTION`. Export a separate random token in the bridge and client environments. The example uses a single shell.

```sh
export ACP_ACCESS_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
acp-bridge --read-only --retention 0 --port 8170 --mcp stock -- python catalog.py &
bridge_pid=$!
# The local client waits up to three seconds for discovery before sending input.
acp-bridge --ask http://127.0.0.1:8170 --retention 0 --check pens
kill "$bridge_pid"
```

For a slower startup wait for the printed origin. For A2A replace `--mcp stock -- python catalog.py` with `--a2a http://127.0.0.1:8011/desk` on the listener. The client needs only ACP_ACCESS_TOKEN. Keep upstream tokens in the listener environment. A successful call returns JSON containing `status`, `text`, `skill`, `offerId` and `messageId`. If execution is unconfirmed, inspect the upstream before trying again. The local listener serves a single principal. Keep it private. No account history, ACP token or arbitrary tool selection is forwarded.

## Embed in Python

```python
import os
from acp_continuity.bridge import a2a_reader, mcp_reader, read_provider

access_token = os.environ["ACP_ACCESS_TOKEN"]
reader = a2a_reader("https://agent.example/desk", token=os.getenv("ACP_UPSTREAM_TOKEN"))
provider = read_provider(reader, access_token=access_token, retention_s=60)
```

Use the same provider with the SDK's ASGI adapter. For MCP, substitute `mcp_reader(["python", "catalog.py"], "stock")`. The bridge exposes the English `acp.continuity.answer.v1` contract. Use separate trusted pools for different purposes. It does not turn an upstream into a native signer or support writes.
