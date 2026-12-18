# ACP Router

Give your usual bot one tool per approved capability. A named request like “Ask Muse to find a public Threads post by @nasa” pins the destination. “Find a public Threads post by @nasa” lets the router select an authorized provider. The host interprets the language and calls the typed tool. The router enforces the grant and validates its input.

**[Start with a direct connection](DIRECT.md)** if the provider already exposes a suitable MCP tool. Configure only the home bot. This requires no shared ACP server. Personal assistant features may differ from the vendor's public API.

Use the optional router for several providers or a bot that needs to collect work. A service operator can run this reference implementation in a separate deployment for each owner. End users need no desktop app. This is a single-owner example using connector credentials. It does not sign users into third-party accounts. Sign in with each provider and approve its own permissions.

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

The highest authorized priority wins. Equal priorities require clarification. An explicit provider never falls back. A read can search for trains if a real provider is configured. Ticket purchases, writes and session creation are excluded. A separate signed-in purchase flow must enforce informed confirmation and reconciliation before retrying any uncertain transaction.

## Trust and limits

- The router can see each subject and answer. It does not receive chat history. A syntactically valid identifier can still be private. Use public data only. Provider-side logging, cost, approvals and retention remain subject to that provider.
- Inbox records are inaccessible after ten minutes from creation. A storage alarm prunes expired entries. Platform backup retention is separate. Work is claimed once, with no automatic reassignment after a lost response. Identical pending reads and completed reads within 30 seconds reuse one job. The inbox holds up to 12 unexpired jobs per route.
- Direct requests use reviewed HTTPS origins, disable redirects and never retry a failed acceptance. Configure DNS and outbound network controls at the operator boundary. A provider must enforce its own atomic anti-replay checks across isolates.
- This is a bearer-authenticated private integration. For shared hosting add owner authentication, per-principal grants, quotas, key management and audited revocation. Do not share a single deployment's credentials across owners. For ACP OAuth deployment see the [resource server example](../oauth/).
