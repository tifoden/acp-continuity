# Add ACP to an existing agent

Use existing MCP tools and A2A agents without changing their server code. Start with a read or review a single action. A compatible server can return a Task for later collection.

## ACP Router

Use Node.js 22.13+ to connect multiple read tools. Scan reads local settings without starting servers. Inspect the source files before selecting any server in init. A selected command runs with your permissions.

```sh
npm install acp-continuity-router@0.5.0
npx acp-router scan
npx acp-router init
```

Open the private local link from manage to review read permissions, group equivalent tools by skill and set limits. Policy changes apply on the next call. Restart after changing grants or history settings. The Router can compare live ACP offers with terms you reviewed for MCP tools. Unknown values fail explicit limits. Optional history records timing and ratings without request or response text.

```sh
npx acp-router manage
```

Choose trusted servers and read tools by number. Save and add the printed entry to your MCP host, then restart the host. Keep the original definitions available. The host chooses tools. The router checks grants and selects a single destination for each call. Use the separate bridge below for reviewed writes.

Check approved connections and preview the decision for a shared documentation search. The optional preset uses four public endpoints. Use public queries only. The preview can request terms but never accepts an offer or executes a tool. Enable identifier filtering in manage if repository paths and package names must stay local.

```sh
npx acp-router demo --skills --config public.json
npx acp-router doctor --config public.json
npx acp-router explain docs.lookup.v1 --config public.json
```

Run three fixed public checks in parallel with disposable settings. Results stay local until you choose to share them. For restricted reads, the Router supports exact query lists and a separate signed MCP entry for structured inputs and scoped media references.

```sh
npx --yes acp-continuity-router@0.5.0 pilot --public
```

Preview a replacement policy offline with impact. The developer preset adds documentation fetch and code examples. Policy-only edits take effect on the next call. Restart after changing grants or history settings. Signed recovery is optional and stores complete records locally.

```sh
npx acp-router demo --developer --config dev.json
npx acp-router export-policy candidate.json --config dev.json
npx acp-router impact candidate.json --config dev.json
```

[npm package](https://www.npmjs.com/package/acp-continuity-router/v/0.5.0) · [Docker setup](https://github.com/tifoden/acp-continuity/tree/main/integrations/router/local) · [Measured results](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/local/RESULTS.md)

## Install

The npm CLI runs on Node.js 22.13+ without Python or uv. The PyPI CLI runs on Python 3.11+. Each server keeps its own runtime.

### Node.js

```sh
npm install acp-continuity-client@0.4.0-draft.2
npx acp-bridge --read-only --retention 0 --check pencils --mcp stock -- node node_modules/acp-continuity-client/cli/catalog.mjs
export PATH="$PWD/node_modules/.bin:$PATH"
```

The Node example starts the included local server. Expect `24 available` without an external account.

### Python

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'acp-continuity[mcp]==0.4.0a1'
```

Choose one path. Only use a trusted, isolated upstream already restricted to reads. The examples assume no charge and zero retention. Set `--retention` to the actual maximum seconds and `--price` to the price in micros. Stop if you cannot establish these terms. The bridge cannot enforce the upstream's declarations.

For A2A alone, remove `[mcp]` from the install line. The core has no runtime dependencies. Keep the bridge environment separate from your existing server.

## MCP stdio

Use the tool name and the command you normally use to launch your existing MCP server. Put the command last, after a literal double dash.

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

For the [sample server](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py), expect `24 available`. One string argument is inferred. For multiple properties select one with `--argument item`. Other properties must be optional. A single text block or single string result works automatically. For a structured result with several fields, select one with `--field title`. Add these flags before the double dash. The bridge rejects explicit write or destructive hints. Hints alone cannot establish safety.

PyPI · The bridge client uses MCP SDK 2.3.0. Run an older FastMCP server with its original interpreter. Keep the server source unchanged.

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

The [sample server](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py) runs with `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` in another terminal. Expect `Open until 18:00`. This binding accepts one direct agent message containing one text part. Use the Task mode below for delayed results. Streaming and JSON-RPC are outside this binding.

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

Use the same provider with the SDK's ASGI adapter. For MCP, substitute `mcp_reader(["python", "catalog.py"], "stock")`. The bridge exposes the English `acp.continuity.answer.v1` contract. Use separate trusted pools for different purposes. For writes use the separate reviewed path below.

## Review an action

Use a trusted endpoint restricted to one operation and account. Put the exact upstream arguments in a private JSON file. Use reservation, payment or message. Verify all terms including payee, currency, fees, cancellation, dates or recipient as applicable. Do not approve if any consequential term is missing. Never include secrets or card data. The example uses a fictional sandbox endpoint.

```sh
echo '{"to":"demo@example.invalid","body":"Review the attached plan."}' > message.json
acp-bridge --action message --id demo-001 --retention 60 --input message.json --mcp send --mcp-url https://sandbox.example/mcp
```

The terminal shows the destination, arguments and proposed terms before any upstream request. Type the displayed code once or decline. MCP receives the exact tool arguments. A2A receives a data part. The operation label does not translate schemas or enforce a merchant contract. Only use a service that accepts this payload. The bridge price is separate from the transaction total.

## Resume without resubmission

Add --task only for an A2A 1.0 Task endpoint or MCP 2025-11-25 Tasks tool. Use --read-only instead of --action for asynchronous reads. The initial review covers polling. Repeat the identical command with --resume to retrieve a pending result. The example requests no initial wait. A successful Task must return one text artifact or selected MCP text field.

```sh
echo '{"date":"2030-01-01","rooms":1,"totalMinor":15000,"currency":"USD"}' > stay.json
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays --resume
```

The local journal in ~/.acp/bridge stores operation IDs, request fingerprints and pending task references. Protect this directory. Recovery requires the same local state, credential, parameters and a server that retains the Task across sessions. If submission is uncertain, reconcile with the service before any new operation. No cross-service exactly-once guarantee.