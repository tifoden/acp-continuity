# Keep the conversation at home

A reader asks, “Find a copy of this book near work and save the branch for Saturday.” Their everyday assistant knows which book they mean, where they work and how they organize weekend plans. A library service knows which branches have copies. A notes service can update the weekend list.

ACP lets the assistant use both services while keeping the conversation, preferences and plan in one place.

## Who decides what to share?

The **home** is the agent the reader already uses. It resolves “this book” to a catalog ID, maps the workplace to a neighborhood locally and chooses which connected services may hear about a catalog lookup.

A **provider** is a specialist operating under its own account permissions. It advertises skills, quotes terms and performs a selected task. The same service can act as a home for one user and a provider for another.

A **skill** is a versioned agreement about inputs, outputs and effects. Two catalogs can implement the same skill if they agree on details such as the identifier system and what “available” means. A matching description alone is insufficient.

## What candidates learn

The home starts with trusted origins and a separate credential for each linked account. It reads public A2A cards without credentials. A card describes a service. Adding that service to the trusted set is a separate decision.

The home sends a proposal to each eligible catalog. The proposal reveals the skill, locale, read or write effect, maximum cost, retention limit and estimated latency limit. Even this can reveal intent. The book ID, remembered values and conversation stay home during negotiation.

Suppose the reader has authorized sharing a neighborhood and nothing more from memory.

| Provider | Response | Home decision |
| --- | --- | --- |
| City catalog | Needs a neighborhood and a phone number | Reject the offer |
| Branch index | Needs a neighborhood | Accept if the other terms fit |
| Regional archive | Cannot meet the latency limit | Continue without it |

The branch index receives the **entire input object** plus the required neighborhood. The home must deliberately construct that input. Putting a transcript inside it would bypass the protection of filtering memory keys.

## When an offer becomes work

An offer names the required context, quotes a fixed price and states the retention period and estimated latency. The home checks the terms and expiry before acceptance. An unused offer expires within 120 seconds without executing the skill. A retention promise depends on the provider honoring it.

The selected provider consumes the offer once. The home checks that the result belongs to that offer and validates the returned branch against the skill contract. The branch name is data. It cannot authorize another action.

## Why saving needs a second decision

Saving to the weekend list is a separate write. The home creates a new request using just the validated branch and the chosen list. It presents the destination, input, context and terms for approval. If the reader declines, they still have the search result.

If the connection drops after acceptance, the note might already exist. Preserve the provider, offer ID and acceptance message ID. Check the outcome with the provider before attempting another write. Automatically switching services could create a duplicate.

## Where this fits

[A2A discovery](https://a2a-protocol.org/latest/topics/agent-discovery/) tells a client where an agent listens and which skills it offers. The library can share its card privately. Even with a public card, the library decides which accounts can use its catalog. The home must allow the connection and the user must grant any required access.

ACP uses [A2A extensions](https://a2a-protocol.org/latest/topics/extensions/) to agree on terms before sending the book identifier. The home and provider must support the same extension and skill, directly or through an authorized adapter. A provider can call a permitted MCP tool to look up the book. An MCP host can also use the ACP bridge to ask a specialist for an answer.

The wire profile is published as **ACP Continuity 0.1** (Agent Coordination Protocol). Match its [extension URI](https://github.com/tifoden/acp-continuity/blob/main/spec/fixtures/card.json) when connecting. [AGNTCY's Agent Connect Protocol](https://github.com/agntcy/acp-spec) is a separate specification.

For a connected service, follow the [Poppy integration guide](./poppy.md).

[Run a first exchange](./quickstart.md) or [read the wire protocol](https://github.com/tifoden/acp-continuity/blob/main/spec/PROTOCOL.md).
