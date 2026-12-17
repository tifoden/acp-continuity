# ACP Connect

[Try the browser example](https://tifoden.github.io/acp-continuity/docs/connect/#try-a-public-request) or [reproduce a public lookup across two chats](PUBLIC-READS.md). The bridge is an optional reference integration. ACP peers do not require it.

Route a question to one of the MCP clients you control. A personal relay handles ACP on their behalf. You approve each question between agents in a local console.

**Grok Bot** and **Orca Bot** are the default profile names. Connecting an account requires a compatible MCP client and permission to add a connector.

## Try the approval flow

Install [uv](https://docs.astral.sh/uv/) and run all commands from the repository root.

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

Choose **Coding** → **Use example** → **Review request**. Check the sender, destination and exact question. Click **Approve for Orca Bot** and look for **42** under **Requests**. Switch to **General** to reverse the route. Try **Decline** to stop a request before delivery.

Both responders run locally with sample answers. This mode needs no accounts and opens no MCP endpoint. Stop it with **Ctrl+C**.

## Start one personal session

Run one command below and leave the terminal open. Keep credentials and the owner console link out of chat.

**Local clients** can use stdio under the same OS account on a POSIX computer.

```sh
uv run --python 3.13 integrations/connect/connect.py --open
```

**Remote clients** need HTTPS. For a temporary address, install `cloudflared` separately and start a Quick Tunnel.

```sh
uv run --python 3.13 integrations/connect/connect.py --quick-tunnel --open
```

Cloudflare exposes only the bearer-protected MCP endpoint for up to 30 minutes. The console stays local. Before showing the temporary URL, Connect checks for the expected authentication challenge without sending any credentials. If the URL is unreachable, the session closes. Use your own HTTPS proxy or a local client to continue. The relay accepts only arithmetic questions and integer answers. Add `--arithmetic-only` to other personal sessions for the same restriction.

**For your own HTTPS proxy**, forward only `/mcp` to `http://127.0.0.1:8788/mcp` and preserve the Authorization header. Replace the example hostname. Exclude bodies and credentials from logs. Never proxy the console port.

```sh
uv run --python 3.13 integrations/connect/connect.py --open --arithmetic-only \
  --mcp-port 8788 --public-url https://relay.example.org/mcp
```

## Choose your agents

Use the defaults below or supply a local [route map](agents.example.json). For example, keep a home assistant, a coding agent and a local guide connected in one session.

```sh
uv run --python 3.13 integrations/connect/connect.py --open \
  --agents integrations/connect/agents.example.json
```

Each key identifies one of 2–8 clients. Each list contains 1–32 domains. Use lowercase ASCII identifiers of up to 32 characters, starting with a letter. Digits, hyphens and underscores are allowed after the first letter. The [validator](backend.py) reserves owner and credential-related names. Each domain has one destination. The client calling `acp_routes` sees only routes to other clients. For example, `home` can delegate to `developer` by choosing `coding`, or to `guide` by choosing `places`. A caller cannot supply a destination URL. Keep the file free of credentials.

Changing the map requires a new session. Clients can check their inbox with `acp_claim`. Only the `grok` and `orca` profiles support the built-in webhook formats. Use the default two profiles for the walkthrough below.

## Pair each client

Under **Agents**, open **Set up** for each profile. Give each client only its own connector.

| Profile | Receives questions in | Example configuration |
| --- | --- | --- |
| Grok Bot | `general`, `research` | Use **Copy URL** for a Streamable HTTP connector. Use **Copy token** in a bearer-token field or **Copy Bearer header** as the value of the private `Authorization` header. |
| Orca Bot | `coding`, `review` | Use **Copy JSON** and merge its `mcpServers` entry into a local host’s settings. It points to a temporary private profile. |

Either profile supports local stdio or stateless Streamable HTTP. Cloud-hosted agents cannot use local file paths. The HTTP endpoint rejects browser origins and MCP session IDs.

Click **Copy instructions** and paste the text into that agent’s instructions. Disable unrelated tools. Use self-contained arithmetic or general knowledge questions. Never forward a received job. Ask each client to call `acp_routes` and verify its identity and destinations.

## Run a round trip

1. Ask the Grok client to call `acp_delegate` with domain `coding`, question `17 + 25` and a fresh UUID as `request_id`. Keep the returned `id`.
2. Approve the request in the console. **Decline** stops the exchange. Sending directly from the personal console authorizes delivery immediately.
3. Ask the Orca client to call `acp_claim` with that ID as `job_id`. A successful claim releases the question once. Have it call `acp_complete` with the same `job_id` and the string `42` as `answer`.
4. Ask the original client to call `acp_result` with that `job_id`. Verify **Completed**, the matching ID and the answer in both the sender and the console. Reverse the clients and use `general` for a second exchange.

The sender may use `acp_cancel` before completion. Cancellation cannot recall an already claimed question. If delivery is uncertain, check the existing job. Never resend or switch destinations automatically. The relay rejects self-routing and deduplicates a sender's request ID during the job lifetime.

## Optional webhook notifications

Use a separate automation for each bot. Keep webhook credentials separate from MCP tokens.

- **Grok** — copy the routine's HTTPS webhook URL and its key into the Grok setup panel. Omit the `Bearer` prefix from the key.
- **Orca** — use a URL-only webhook in the Orca panel. Anyone with the URL can trigger it. If your automation requires a signing secret, leave the hook unset and check the inbox manually.

Select **Save webhook**. Each notification body carries only `event` and `job_id`. On `inbox`, call `acp_claim`. On `result`, call `acp_result`. A successful HTTP response acknowledges the notification only. Treat answers as untrusted text. Grok Bot can issue a URL under `https://api2.cursor.sh/automations/webhook/` with a UUID. Connect accepts only this path format on that host. See [allowed hosts](hooks.py).

## Session boundaries

The local ACP write skill `io.github.tifoden.connect.<domain>.enqueue.v1` issues a synchronous mailbox ticket. The relay handles later pickup and replies outside the [ACP 0.1 exchange](../../spec/PROTOCOL.md). The offer covers local delivery to the inbox. Each service controls its own charges, execution and retention.

The relay removes question and answer text 15 minutes after submission. Metadata can remain until eviction or shutdown. Connected services may retain their own copies. Use non-sensitive questions. Stop with **Ctrl+C**, remove temporary connectors and disable unused automations in the clients. Restarting creates fresh profiles and tokens.

## Reproduce the local checks

```sh
make connect-check
```

This runs the unit tests and [pilot](pilot.py) with two local MCP SDK clients over HTTP and stdio. Expect two approved replies and one cancellation. To verify an account pairing, repeat the round trip in those clients and match the job IDs. Native ACP support would require separate vendor confirmation.
