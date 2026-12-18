# Poppy · From a room search to an approved action

“Which rooms are available?” and “Book the garden room” need different permissions. The first request reads a public listing. The second needs an account, a current quote and a decision from the owner.

The receiver is optional. It adds no requirements to the ACP 0.1 wire format.

## Discover a service

The receiver reads the company’s `poppy.json` and OpenAPI description. It publishes only methods that match the operator’s grants and have a ready adapter. Your usual agent can choose by capability. You can also name a provider.

## Sign in

For Direct Sign-In, the receiver can push the authorization request with PAR and bind tokens to a device key with DPoP. Mediated sign-in keeps credentials and one-time codes in the host interface. Blind RSA signatures let the signer authenticate a request without reading its claims.

## Approve a single action

The home agent calls `acp_actions`, then passes the selected `quoted_terms` unchanged to `acp_prepare`. Review the destination, amount, currency and fulfillment in `/review`. Only the owner can approve that revision. Changed terms require a new decision.

Check `acp_status` with the same operation ID. If the outcome is uncertain, reconcile it with the provider before trying again.

## What we verified

**Grok Bot → Stays** — Grok Bot selected the room search without a provider name. Both rates returned to the same chat. No room was booked.

**Cliffside Retail** — The demo accepted blind PS384 signatures and mediated sign-in. A resource-specific token allowed MCP tool discovery.

**Print with Poppy** — The public sandbox requires registration. A separate local instance quoted USD 13.05 for one print. The proposal expired without approval or payment.

The Stays authorization server accepted a pushed request with DPoP. Token refresh with DPoP, browser approval references and UCP profile matching were tested locally. Full UCP checkout and external payment confirmation remain unverified.

[Receiver setup and tests](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/POPPY-SANDBOX.md) · [Protocol reference · Poppy 1.0](https://personalagentprotocol.org/docs/1.0/spec) · [ACP 0.1](https://github.com/tifoden/acp-continuity/blob/main/spec/PROTOCOL.md)
