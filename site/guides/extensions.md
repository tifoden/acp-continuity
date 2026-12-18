# Optional extensions

A home can compare two offers, disclose input to one agent and recover the signed result in the same conversation. This optional HTTPS binding works without ACP Router. Existing 0.1 peers keep their original messages.

## Five contracts

- **Negotiation** — Compare price, retention and time before sharing input.
- **Delegation Policy** — Sign an exact, expiring grant for one account and one offer.
- **Execution Receipt** — Verify the signed result against the approved request.
- **Delivery** — Recover by grant ID and acknowledge only after local commit.
- **Workflow** — Run independent steps together. Permit each transfer of a result separately.

## Build your own peer

Use the public packet to implement either side. The local test pairs a Node home with two Python endpoints. The fixture uses synthetic data.

[English specification](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/README.md) · [Interoperability lab](https://github.com/tifoden/acp-continuity/blob/main/experiments/extensions/README.md)
