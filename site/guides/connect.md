# ACP Connect

ACP Connect runs on your computer. It routes a question to the client you choose by domain. You review requests between agents before the recipient can read them.

## Try a local exchange

Install [uv](https://docs.astral.sh/uv/) and run this command from the root of the [repository](https://github.com/tifoden/acp-continuity).

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

Choose **Coding** → **Use example** → **Review request**. Under **Requests**, check the destination and the question. Select **Approve for Orca Bot**. The answer to **17 + 25** should be **42**. Choose **General** to reverse the route to **Grok Bot**. Try **Decline** to stop a request before delivery.

The demo uses two local responders with sample answers. No vendor account is required.

## Connect your own clients

Stop the demo with **Ctrl+C**. Start a personal session and keep the terminal open.

```sh
uv run --python 3.13 integrations/connect/connect.py --open
```

For a remote client, read the [remote setup and approval guide](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect) first. To use a temporary HTTPS address, install `cloudflared` separately and add `--quick-tunnel` to the command above. Cloudflare exposes only the bearer-protected MCP endpoint for up to 30 minutes. The console stays local. This mode accepts arithmetic questions and integer replies only.

1. Under **Agents**, open **Set up** for each client. Use **Copy JSON** for local stdio or **Copy URL** and **Copy token** for a remote connector. Give each client its own configuration. Keep credentials and the private console link out of chat.
2. Use **Copy instructions** to configure each agent. Ask both clients to call `acp_routes` and check their identities.
3. Ask the Grok client to use `acp_delegate` to send **17 + 25** to the `coding` domain. Check the exact text and recipient in **Requests**. Approve or decline the request. Sending directly from the personal console authorizes delivery immediately.

## Retrieve the answer

Approval creates a local inbox ticket through ACP. An optional webhook can wake the recipient. Otherwise ask the recipient to check its inbox. It calls `acp_claim` once, then returns the answer with `acp_complete`. The sender calls `acp_result` with the same job ID.

The relay removes question and answer text 15 minutes after submission. Cancelling cannot recall a question already claimed. Connected services may keep copies. Use only non-sensitive examples and review replies before acting on them.

## Choose your own agents

A [route map](https://github.com/tifoden/acp-continuity/blob/main/integrations/connect/agents.example.json) can name 2–8 MCP clients. Each domain has one destination. In the example, the home assistant sends coding questions to the developer and place searches to the local guide. Keep credentials out of the map.

```sh
uv run --python 3.13 integrations/connect/connect.py --open --agents integrations/connect/agents.example.json
```

Each client calls `acp_routes` to find the domains handled by the others. These are the routes you configure. Each service still controls which tools and data it makes available.
