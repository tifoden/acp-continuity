# ACP Router

[Connect signed providers and verify receipts](SIGNED.md)

[Mixed routes, parallel reads and durable Task hosting](FEDERATION.md) · [Dependent workflows and approvals](WORKFLOWS.md)

[Connect an OAuth client](GATEWAY.md) · [Approve structured operations](OPERATIONS.md) · [Run approved actions in the cloud](HOSTED.md) · [Use Poppy services](POPPY.md)

Give your usual bot one tool per approved capability. Naming a provider pins the destination. Asking for a public post without naming a provider lets the router select an authorized connection. The host interprets the language and calls the typed tool. The router enforces the grant and validates its input.

**[Start with a direct connection](DIRECT.md)** if the provider already exposes a suitable MCP tool. Configure only the home bot. This requires no shared ACP server. Personal assistant features may differ from the vendor's public API.

Use the optional router for several providers or a bot that needs to collect work. A service operator can run this reference implementation in a separate deployment for each owner. End users need no desktop app. This is a single-owner example using connector credentials. It does not sign users into third-party accounts. Sign in with each provider and approve its own permissions.

[Discover and synchronize visible tools](DISCOVERY.md) when a provider has no catalog API. Reports are private to the owner. [Let the owner list and approve a read](EXECUTION.md) without adding a route for each tool.

| Route | What the home bot can do | Receiver requirements |
| --- | --- | --- |
| Direct ACP | Discover a pinned skill, negotiate, accept one offer, validate the direct result | An ACP provider with its own authenticated endpoint |
| Direct MCP | Discover a pinned tool, validate its schema, send one public identifier | An existing MCP server, such as DeepWiki |
| Inbox | Submit a single public subject and wait for the other bot's result in the same chat | Authorized outbound requests, a trigger or schedule, and a way to store a credential securely |

Only the first route uses the ACP wire protocol. The others are compatibility adapters. A tool list describes configured grants, not a live readiness guarantee. Vendor names identify examples, with no claim of vendor endorsement.

## Connect both ends once

Ask your operator for the HTTPS address, two separate grants and the watch path. Never put a credential in a chat, URL, hook script or shared file.

1. On the receiving bot, configure an HTTPS connector scoped to the exact router host. Choose bearer authentication and enter only the receiver key in its secure field. Verify that an authenticated GET to `/ready` returns the expected provider and capability.
2. Set up the receiver using [the hook instructions](RECEIVER.md). The watcher has no credential and receives only an opaque event ID or null. An authenticated agent handles each event. An outbound-only bot without a wake mechanism cannot provide unattended replies.
3. On the home bot, add a Streamable HTTP MCP connector with the operator's URL ending in `/mcp`. Set the secure `Authorization` header to the home header including its Bearer prefix. Save [the private routing instruction](SKILL.md) once. Check which bots on the account can use this grant.
4. Ask the home bot for a public repository's documentation topics. Then try the named and unnamed Threads requests above with two different handles. Observe the chosen tool, the single claim and the result in that chat. An acknowledgment alone proves only submission. Hosts may require additional reviews or stop waiting early.

The home bot calls `acp_result` with the same job ID while pending. Each call waits up to 18 seconds. No user needs to move a request or a response. A provider approval prompt, lost session or stopped trigger can still interrupt the exchange.

## Verify both directions before connecting accounts

Run the following from the repository root with Node.js 22+ and uv installed. Each run starts an isolated loopback router and two official MCP SDK clients. One waits for an answer while the other independently claims and completes the work. The check covers a named request, an automatic choice and an unavailable destination. No vendor receives a request. Replies are synthetic.

```sh
uv run --no-project --python 3.13 --with mcp==1.30.0 python -B integrations/router/verify.py
uv run --no-project --python 3.13 --with mcp==2.3.0 python -B integrations/router/verify.py
```

## Deploy one private router

This recipe uses Node.js 22+ and Wrangler 4 from the repository checkout. Review [routes.mjs](routes.mjs) first. Disable any unneeded route. Use a fresh Worker name and a separate installation for each owner. Check your account, service limits and quotas before enabling polling.

```sh
cd integrations/router
npm ci --ignore-scripts
node --test *.test.mjs
node setup.mjs
npx wrangler@4 whoami
npx wrangler@4 deploy --secrets-file .private/bindings.json
```

The generated files are local to the operator. Supply `.private/home.txt` only to the home connector and `.private/receiver.txt` only to the receiver using secure inputs. The unprivileged event path is in `.private/watch.txt`. The Worker stores the two SHA-256 verifiers and the random watch identifier. Move the credentials to an appropriate private store and remove leftover local copies. Use the secure deployment workflow of your provider for additional upstream secrets.

For a new owner or a credential change, create a fresh pairing, replace all three bindings together and reconnect. Rotation selects a different inbox. Revoke access by removing a grant and redeploying, or removing its credential binding. Disable the watcher and disconnect the corresponding apps. Removing a chat instruction alone does not invalidate a credential. Do not reuse old bindings.

## Add a provider

The allowlist is code owned by the host. Each record gives the provider, aliases, capability, description, explicit permission, effect, priority and a subject validator. Use a public handle, repository or short search term. The caller cannot set a URL, tool name, argument key or token. Grant only tools and scopes you have verified.

```js
{
  provider: "library", aliases: ["catalog"], capability: "catalog.lookup",
  description: "Look up a public book title.", effect: "read",
  enabled: true, priority: 5, pattern: "text", transport: "acp",
  url: "https://library.example", skill: "org.example.catalog.lookup.v1",
  argument: "query", secret: "LIBRARY_TOKEN"
}
```

Replace the example origin and skill. Store the upstream token separately. The ACP adapter uses the [SDK wire codec](../../site/engine/wire.js), a zero-price read with no retained input or context requested, and a 30-second deadline. It accepts a single text or value string. See [DIRECT.md](DIRECT.md) for an MCP example. Each inbox requires its own receiver verifier and watch path. Add an answer validator for the capability before enabling delivery.

For mixed transports and static adapters, the highest authorized priority wins. Equal priorities require clarification. For matching native ACP routes, compare live offers as described below. An explicit provider never falls back. A read can search for trains if a real provider is configured. Ticket purchases, writes and session creation are excluded. A separate signed-in purchase flow must enforce informed confirmation and reconciliation before retrying any uncertain transaction.

## Trust and limits

- The router can see each subject and answer. It does not receive chat history. A syntactically valid identifier can still be private. Use public data only. Provider-side logging, cost, approvals and retention remain subject to that provider.
- Inbox records are inaccessible after ten minutes from creation. A storage alarm prunes expired entries. Platform backup retention is separate. Work is claimed once, with no automatic reassignment after a lost response. Identical pending reads and completed reads within 30 seconds reuse one job. The inbox holds up to 12 unexpired jobs per route.
- Direct requests use reviewed HTTPS origins, disable redirects and never retry a failed acceptance. Configure DNS and outbound network controls at the operator boundary. A provider must enforce its own atomic anti-replay checks across isolates.
- This is a bearer-authenticated private integration. For shared hosting add owner authentication, per-principal grants, quotas, key management and audited revocation. Do not share a single deployment's credentials across owners. For ACP OAuth deployment see the [resource server example](../oauth/).

## Discover read capabilities

Each owner grants a server, a unique namespace and a single public subject type. The home model selects a tool from MCP `tools/list` and omits the provider unless the user specifies one. No language-specific routing table is needed. A host that caches tools must refresh its list when a catalog changes.

Example grant for a restricted MCP service in `routes.mjs`:

```js
{
  provider: "library", namespace: "books", enabled: true,
  transport: "mcp", url: "https://library.example/mcp",
  effect: "read", pattern: "text", discover: "restricted-reads"
}
```

Only grant an endpoint whose entire accessible scope is trusted for public reads. The server must enforce that permission. Annotations alone cannot enforce it. The router discovers tools with one required string and an explicit read-only hint. It checks the schema and effect again before dispatch. For an audited anonymous public server with missing hints, an operator may explicitly set `allowUnannotatedPublicReads: true`. Credentialed servers cannot use this exception. Descriptions are generated locally. Unsupported shapes, duplicate dynamic names and conflicts with pinned names are excluded.

For a bot that can receive work, use an inbox grant instead:

```js
{
  provider: "engineer", namespace: "code", enabled: true,
  transport: "inbox", receiver: "ENGINEER_HASH", watch: "ENGINEER_WATCH",
  effect: "read", pattern: "repository", validate: "plain",
  discover: "restricted-reads"
}
```

Use separate receiver and watch secrets per bot as described in [receiver setup](RECEIVER.md). With its own receiver credential, the bot sends `POST /catalog` with a snapshot of up to 32 permitted reads, for example `{"tools":[{"name":"repository_summary","effect":"read"}]}`. Send the snapshot on setup and each change. An empty list withdraws the tools. The list persists until replaced. A claim includes the selected action and namespaced capability. Resolve the action against the bot's current authorized connector list before running it. Treat the subject and answer as data. Existing jobs can still complete after withdrawal. Revoke the grant to isolate the queue. Bots need an execution trigger and secure outbound access. A chat login alone cannot supply either.

## Compare native offers

For two to twelve unnamed native candidates advertising the same capability, skill and locale, the router collects live offers concurrently for up to three seconds. Per-route maxima default to zero price, zero retention and 30 seconds estimated execution. Only context-free reads qualify. Rank by price, retention, ETA, descending priority and provider name. Send the subject only to the winner. An uncertain acceptance never triggers a second execution. Pinned requests stay pinned. MCP and inbox routes provide connectivity without issuing ACP offers. Provider retention is a commitment that requires separate auditing.

See [the experimental Task binding](../../docs/A2A-PROPOSAL.md#experimental-task-binding) for longer reads.

## Personal connectors

[Pair a private read provider and review each request](PERSONAL.md). Disabled by default.

## Deploy from existing MCP settings

[Local or Docker setup](local/README.md) · [Public workload results and independent pilot](local/RESULTS.md)

Use the CLI to discover local server definitions, approve a subset of reads, and print a single stdio entry for your existing host. Map equivalent reads to one skill and compare live ACP offers with locally reviewed MCP terms. Run `acp-router manage` to review grants, cost limits and optional feedback on this machine. No changes to the ACP wire profile are required.
