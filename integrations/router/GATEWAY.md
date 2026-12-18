# OAuth connector gateway

Use a dedicated installation per owner. The optional Worker endpoint `/connect/mcp` supports OAuth code flow with S256 PKCE, resource metadata and dynamic client registration through [Cloudflare Workers OAuth Provider](https://github.com/cloudflare/workers-oauth-provider). Clients manage their own access and refresh tokens. The owner never needs to paste a receiver key into a chat.

1. Install the locked Worker dependency with `npm ci --ignore-scripts` in this directory. Follow [owner login setup](PERSONAL.md). Use the same exact HTTPS origin for discovery, registration and token requests.
2. Create a separate Cloudflare KV namespace and add it to the operator's private Wrangler configuration as `"kv_namespaces": [{"binding":"OAUTH_KV","id":"<namespace-id>"}]`. Keep the existing inbox, owner and provider bindings. Without KV the gateway is disabled.
3. Add the remote MCP URL to the personal client. Choose OAuth. Verify the exact callback before consenting. HTTPS callbacks and native loopback callbacks with a high port are accepted. Use a private browser session paired to the owner. A fresh browser may need to sign in through GitHub in a second tab before continuing.
4. Confirm that public clients see only the explicitly enabled public documentation read. Access tokens last 15 minutes. The configured refresh lifetime is seven days. Disconnect the client when finished. Removing an OAuth grant does not undo a previously executed action.

| Authority | Boundary |
| --- | --- |
| acp.read | Explicit `oauthPublic` MCP reads without provider secrets. No personal tools or writes. |
| acp.propose | Disabled by default. Requires a pinned `OAUTH_PROPOSER_CLIENT` ID and explicit consent. Exposes only action discovery, proposal and status for the owner's configured operation inboxes. |
| Owner | Separate authenticated review session. No MCP scope can approve an operation. |
| Receiver | Dedicated host-side credential for its own inbox. OAuth clients cannot claim jobs. |

Only pin a private client you control. A proposal client may see account aliases and receipts and must have the same audience as the private home. Do not enable a shared client ID for this role. The gateway authenticates the connection to ACP. It does not supply third-party connector credentials.

## Project checks

Dots and Orca Bot each used a paired OAuth connection to return two documentation headings for a public repository. In an interactive Claude Duet session, the assistant identified `mcp__ACP_Public__acp_repository_topics` and returned the first two top-level headings of `modelcontextprotocol/python-sdk`. An independent call returned the same headings. This check covers public reads only. The [Hermes check](verify_hermes.py) uses an isolated registry and an in-memory inbox. The [OpenClaw check](verify_openclaw.py) probes both MCP roles with temporary credentials. These are independent checks, not vendor endorsements.
