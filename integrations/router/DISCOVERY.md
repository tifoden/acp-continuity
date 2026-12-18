# Discover tools from a running agent

A paired receiver can report the tool definitions already visible in its runtime. This optional router feature requires no vendor catalog API. The owner can inspect observations in **Review access** at `/review`. One entry represents a connector/action pair. Several actions can belong to one service.

## Choose a trigger

1. Enable `observe: true` on the receiver's existing enabled inbox grant in [routes.mjs](routes.mjs). Redeploy the router. Use one receiver identity per stable inventory scope.
2. For a host with access to its tool registry, subscribe to changes and scan at startup. For MCP, consume every page of `tools/list` and refresh on `notifications/tools/list_changed` when available.
3. For a bot with only model-visible tools, attach the [receiver instructions](skills/acp-discovery/SKILL.md) to its existing completion hook and pair its receiver MCP endpoint at `/receiver/mcp`. Run once after pairing. A saved instruction needs a host that actually runs it. No idle model polling is necessary.
4. Check the revision and timestamp under **Reported by**. Change the tool set in a sandbox and verify that the next report replaces it. At 24 hours the UI marks a report stale. This is a freshness warning, not proof of disconnection.

A host that exposes neither a registry nor visible declarations cannot be inspected by this adapter. A sleeping bot without a cloud hook will catch up on its next run. Context-dependent tool selection can make a scan incomplete. Skip those scans.

## Host integration

The host supplies the registry and event callback. Use a private server-side credential store. The JavaScript helper accepts MCP tools, OpenAI function declarations in either API shape, Anthropic custom tools and Gemini function declaration groups.

```js
import { observeTools, reportHTTP } from "./self-report.mjs";

const watcher = observeTools({
  request: reportHTTP(process.env.ACP_ORIGIN, process.env.RECEIVER_KEY),
  scan: async () => {
    const services = await registry.listAll(); // throw on incomplete results
    return services.map(service => ({
      connector: service.publicAlias,
      state: service.connectionState ?? "available",
      tools: service.modelTools
    }));
  },
  subscribe: refresh => registry.onChange(refresh), // return unsubscribe
  intervalMs: 0, // event-only, default is a local refresh every five minutes
  onError: () => console.warn("Inventory refresh failed")
});
await watcher.ready;
// On shutdown, await watcher.close().
```

Use only non-sensitive aliases and tool names. The helper lowercases action names and drops descriptions, input schemas and ACP control functions. Syntax checks cannot detect personal information in otherwise valid names. Filter or alias them locally first. Connection defaults to unconfirmed. Effects default to unknown unless supported by annotations.

## Receiver exchange

Use the existing receiver bearer credential over pinned HTTPS. Never send a key to the model. Before scanning, call `acp_revision({})` or `GET /observations`. Submit a complete replacement with `acp_report` or `POST /observations` using JSON.

```json
{
  "revision": 0,
  "tools": [
    {"connector":"docs","action":"search","state":"available","effect":"unknown"}
  ]
}
```

Each accepted report increments the revision, even if unchanged. The receipt includes `count`, `changed` and `withdrawn`. A stale revision returns HTTP 409 or an MCP tool error. Discard the scan. Never replay it with a newer revision. A successful empty scan removes all observations. Keep each snapshot within 64 pairs and the 16 KiB request limit. See [schema](observation.mjs).

Reports are unverified and stored as the latest snapshot per receiver. They cannot list a new tool for the home bot. A reported disconnection or write withdraws matching private entries and drops outstanding jobs. A previously connected pair that disappears or loses connected read status has the same effect. This matches by connector and action across account aliases. Already started reads cannot be undone. Reconnection does not restore a grant.

For execution, [list an observed read](EXECUTION.md) or use a [trusted local receiver](RECEIVER.md) and [owner approval](PERSONAL.md). Recheck access before every private read. A declared connection alone says nothing about access to any particular record.

## Reproduce locally

From the repository root, run the following with Node.js and uv installed.

```sh
node --test integrations/router/*.test.mjs
uv run --python 3.13 integrations/router/verify_formats.py
for version in 1.30.0 2.3.0; do
  uv run --no-project --python 3.13 --with mcp==$version python -B integrations/router/verify.py
done
```

The SDK check serializes local fixtures without model calls. The MCP checks use a loopback router. Neither test certifies hosted products or their background execution policies.
