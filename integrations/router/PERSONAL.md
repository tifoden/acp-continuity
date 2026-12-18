# Personal connector reads

This optional router adapter serves one owner and one private home assistant per installation. Only pair a home assistant whose entire audience may receive the approved output. All sessions sharing its bearer credential share its authority. Do not use a shared workspace bot. This is a compatibility adapter, not a new ACP wire requirement.

## Owner workflow

1. Open `/review` on your own trusted HTTPS router. Choose **Sign in with GitHub** and select a paired provider. A self-hosted installation without OAuth uses a separate owner key. Never paste a credential into a chat or a URL.
2. **List for home** discloses the connector, account alias, action and result type to the paired home. Refresh the host's MCP tools. New entries start hidden.
3. Request one read in the private home conversation. The router receives a short filter and returns a job with `approval_required`. The receiver cannot claim it. The home should show the trusted review location and keep the job ID. Never reroute a private request to a public tool.
4. Refresh **Review access**. Check the provider, account, action, filter, expiry and output type. **Allow once** releases that job. **Deny** removes it. Poll `acp_result` with the same job. The first successful private result retrieval consumes it, so a lost response can require a new approval.
5. **Withdraw** deletes outstanding jobs and invalidates the old tool ID. A read already started cannot be undone. The receiver must check local access again. The home or provider may retain data after the router drops it.

## OAuth for owner reviews

Use a private GitHub App with no repository permissions, no webhook and one callback at the exact router origin plus `/oauth/callback`. The identity app does not need to be installed on repositories. Configure these server-side bindings before enabling the login page.

| Binding | Value |
|---|---|
| OAUTH_ORIGIN | Canonical HTTPS origin without a trailing slash |
| OAUTH_OWNER | Numeric GitHub user ID of the designated owner |
| OAUTH_CLIENT | GitHub App client ID |
| OAUTH_SECRET | GitHub App client secret |
| OAUTH_SESSION | Independent random session signing key, at least 32 random bytes encoded as hex |

Keep the original OWNER_HASH for queue isolation. Setting OAUTH_CLIENT disables owner bearer access. The server exchanges the code using S256 PKCE and checks the numeric identity with GitHub. It does not persist the access token. Secure HTTP-only session cookies expire after 30 minutes. Sign-out clears the current browser cookie. Rotate OAUTH_SESSION to invalidate all sessions. A different owner requires a fresh installation and fresh pairing keys. OAuth authenticates the reviewer only. Source account permissions stay with each provider.

## Pair a provider

Set `personal: true` on one trusted inbox route per receiver and use a short lowercase provider identifier. Set OWNER_HASH to the lowercase SHA-256 hex digest of a fresh, independent 64-character lowercase hex token, hashing its ASCII representation without a newline. Store that token separately from both bot keys. Enabling the flag or rotating the owner hash selects a new queue. Drain pending jobs first and refresh public and private catalogs. Only enable a receiver that separates personal claims from public ones and enforces local read policy.

The receiver posts a complete snapshot to `/inventory` with its existing credential. Send metadata only after consent. Use stable non-identifying account aliases, never reuse an alias for another account, and withdraw before changing the meaning of an action. Up to 32 descriptors are allowed. An empty snapshot removes the receiver's inventory entries. Separately [owner-listed observations](EXECUTION.md) have their own lifecycle.

```json
{"tools":[{"account":"primary","connector":"files","action":"count_matches","effect":"read","output":"count"}]}
```

The owner page uses POST /owner with an independent bearer. Every operation includes provider and op. The inspect response has items and requests. Publish and withdraw take an item key. Approve and deny require that key and the exact job ID. Only the router generates IDs. Jobs expire ten minutes after submission, including time spent awaiting approval. The router stores metadata and pending jobs, including filters and replies, in its own storage. This implementation does not provide end-to-end encryption or guaranteed removal from backups.

## Connect an existing runtime

Use [receiver.mjs](receiver.mjs) inside the provider's trusted runtime. Keep the authenticated client local. Wire refresh to initial connection, disconnects, permission changes and tool-list changes. Wire run to a native webhook or cloud event watcher. When the runtime has no change event, refresh on reconnect. The receiver also lists tools again before a read. A bare chat login cannot reveal an arbitrary provider's internal tools.

```js
import { receiver, discoverReads } from "./receiver.mjs";

const agent = receiver({
  origin, key,
  list: () => discoverReads(authenticatedClient, localPolicy)
});
await agent.refresh();
onToolListChanged(() => agent.refresh());
onPending(event => agent.run(event, existingPublicHandler));
```

The host supplies these callbacks. For a native connector, list returns trusted descriptors with connected, account, connector, action, effect, output and a read(filter) function. For MCP, localPolicy receives each read-only tool definition and must return nothing unless the current authenticated account, approved operation, input schema and output projection match. Return a connected descriptor with input(filter) and project(result) functions. Reject unexpected inputs and return only a nonnegative integer up to 999999999 or a redacted single-line summary up to 600 characters. A schema or tool hint alone cannot prove safe behavior. The router checks shape, not the truth or confidentiality of a summary. Bind each action to a stable schema and policy revision.

## Automatic synchronization

For MCP clients call `syncMcp({client, authorize, origin, key, subscribe, onError})` from receiver.mjs once after login. The subscribe callback accepts a refresh function and returns an unsubscribe function. Invoke refresh on connection, account and tool-list changes. An initial scan and a five-minute metadata refresh also run automatically. Use intervalMs: 0 for events only. Await ready before accepting work, then call run on a wake signal and close when the runtime stops. Refresh failures call onError with a generic error and leave the last snapshot in place. Execution always rediscovers locally. On disconnect send an empty snapshot before tearing down the runtime.

For native runtimes use `synchronize(agent, {subscribe, intervalMs: 300000})` with the receiver above. Each provider supplies an authenticated inventory and local policy. The sync loop has no model calls. It cannot inspect tools in a hosted assistant that does not expose an inventory or allow the adapter to run. Hosts that cache MCP tools may need to refresh their tool list.

## Background delivery

Prefer an authenticated event notification on insertion or approval. A webhook receives only a pending signal. A cloud watcher can poll the event path without waking a model on empty checks. After 90 seconds without a claim the result reports delayed delivery. Continue polling the same job. Never silently start another provider or duplicate a read. A sleeping provider without an inbound trigger cannot guarantee timely service. This adapter does not keep a VM awake or schedule recurring model calls.

### Hosts that cache tool definitions

Refresh the host once after upgrading to a router with personal tools. Subsequent changes do not require new tool definitions. Call `acp_discover` with an empty object to see the current owner-published private reads. Pass the chosen name as `tool` and one filter as `subject` to `acp_request`. This operation rechecks visibility, refuses public tools and creates an approval request. Never send a private identifier to a public fallback. If the host still sees only legacy tools, reconnect or refresh its MCP session before sending any private request.
