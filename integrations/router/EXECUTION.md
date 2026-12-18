# Run an observed read

This optional single-owner adapter uses the existing home and receiver MCP endpoints. One receiver registration covers many tools. The operator binds a trusted account and result policy once. The owner chooses the actions to list and approves a specific filter before each call.

## Owner flow

1. In the paired router's **Review access** page, expand **Connected**. Choose **List for home** on a fresh read. This shares its name with your private assistant. It does not start a lookup.
2. Ask the home assistant for a result, for example “Show the first open issue in this public repository.” The [home skill](SKILL.md) uses `acp_discover` at request time, so clients that cache their initial tool list can still see new reads. The home model matches intent to a listed action. It should ask about ambiguous choices and respect explicit destinations.
3. Inspect the provider, connector, action, output and exact filter at `/review`. **Allow once** releases only that job. **Deny** removes it. Each job expires ten minutes after submission. The home polls the same job and consumes the result once.
4. **Withdraw** removes the listing and outstanding work. A disconnected, missing or downgraded read invalidates the listing on the next full report. A report older than 24 hours also invalidates it. The owner must list it again. An operation already started cannot be undone.

The receiver sees the filter after approval. The home and router see it before approval. Use dedicated private identities. Do not send secrets, private chat history or raw records.

## Pair once per receiver

Add an inbox to the operator's [grants](routes.mjs). A private-only inbox needs no public capability or action names.

```js
{
  provider: "specialist", effect: "read", enabled: true,
  transport: "inbox", receiver: "SPECIALIST_HASH",
  observe: true, personal: true, executeObserved: true,
  validate: "plain"
}
```

Supply the digest of a unique receiver credential through the deployment secret store. Configure [owner access](PERSONAL.md) and a separate home credential. Changing an existing public inbox to personal changes its queue identity. Drain existing work first and refresh the inventory after migration.

| Host role | Path | Required behavior |
| --- | --- | --- |
| Home | `/mcp` | Discover, request, then poll by job |
| Receiver | `/receiver/mcp` | Report metadata, claim once, complete once |
| Reviewer | `/review` | Authenticate separately and approve an exact request |

Use Streamable HTTP with a server-managed Authorization bearer header. Keep credentials out of model input and URLs. GitHub login authenticates the reviewer only. OAuth clients can use the [optional gateway](GATEWAY.md) for public reads or a separately authorized proposal scope. Never expose the private endpoints anonymously.

For a hosted agent, attach the [discovery instructions](skills/acp-discovery/SKILL.md) and [receiver instructions](skills/acp-receiver/SKILL.md) to an existing trusted hook. A receiver needs a webhook, a host event or an [outbound watcher](RECEIVER.md). A connector alone cannot wake a sleeping agent. Instructions guide the model but cannot enforce account permissions. Use a read-only connector with a fixed account and minimal data access.

## Bind an MCP tool registry

The [JavaScript adapter](execute.mjs) maps a literal filter to the only string input of a compatible tool. It fetches current declarations again before execution. Unsupported shapes, duplicate names, disconnected accounts, expired claims and destructive hints fail closed. Use this only with a pinned read-only service whose operations are safe for literal filters. Do not bind general-purpose command, browser, network or file tools.

```js
import { bindReads } from "./execute.mjs";
import { receiver } from "./receiver.mjs";
import { observeTools, reportHTTP } from "./self-report.mjs";

const binding = bindReads({
  connector: "library",
  // The host verifies the pinned account and credential scope on every call.
  // Return {client, connected, readOnly, sameAccount}. Throw on scan failure.
  session: () => host.currentReadSession(),
  project: response => response.structuredContent?.publicSummary
});
const { origin, key } = host.receiverPairing();
const watch = observeTools({
  scan: binding.scan,
  request: reportHTTP(origin, key),
  subscribe: refresh => host.onToolsChanged(refresh)
});
await watch.ready;
const inbox = receiver({origin, key, observed: binding.observed});
host.onPending(event => inbox.run(event));
// On shutdown, await watch.close().
```

Here `host` represents the runtime's credential, event and session APIs. Call `watch.refresh()` after account changes. Use one complete snapshot per receiver. When sharing a receiver across several bound services, concatenate the scan results and select the binding by exact connector alias. The projection must return only an approved one-line summary, at most 600 characters. Do not call the legacy inventory refresh on an observation-only receiver.

## Reproduce and interpret the checks

Run from the repository root. The fixture uses temporary identities on loopback. Production deployments must keep home, receiver and owner credentials separate.

```sh
node --test integrations/router/*.test.mjs
for version in 1.30.0 2.3.0; do
  uv run --no-project --python 3.13 --with mcp==$version python -B integrations/router/verify.py
done
uv run --python 3.13 integrations/router/verify_hermes.py
# With openclaw on PATH and its supported Node version
python3 integrations/router/verify_openclaw.py
```

| Environment | Project verification |
| --- | --- |
| Grok Bot to Devin | A home request without provider or tool names selected a newly listed GitHub issue read. The approved public issue number and title returned to the same chat. |
| Muse | Metadata refresh and a preconfigured public search tested separately. No new observed read exercised. |
| Hermes Agent 0.19.0 | Actual tool registry dispatch with synthetic data through report, discovery, approval, claim, completion and retrieval. No model or personal connector. |
| OpenClaw 2026.12.14 | CLI probes listed both sets of MCP tools. No model or job execution tested. |
| Dots and Duet | Dots returned public documentation over OAuth. Duet returned matching public headings via ACP Public in an [interactive session](GATEWAY.md#project-checks). |
| Orca Bot | Public documentation read returned via a dedicated bot and OAuth. Inspect connection status with `orca bot connectors --json` inside the dedicated bot chat. Keep identity fields local. Bind a supported trigger and recheck tool access there. |

These are project-run checks. An MCP client is not necessarily an unattended receiver. This read adapter has no write authority. See [approved operations](OPERATIONS.md) for a separate receiver contract.
