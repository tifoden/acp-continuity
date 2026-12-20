# Returning a verified result to its original conversation

Optional profile for [Extensions v1](README.md). Requires delivery. No additional manifest token, signing domain, callback field or change to ACP 0.1. An implementation with only signed Fetch remains interoperable.

## Pairing and dispatch

A subscription is a local pairing of an authenticated provider account with a home HTTPS origin and a dedicated inbound bearer credential. Both parties MUST explicitly enable it. Credentials MUST be independent of outbound credentials. The home MUST authorize the account and destination before dispatch and again before display. Revocation stops push attempts. Never infer a destination from a task, a model output, or a URL in a message.

Before sending a Grant the home MUST persist the grant ID, signed Grant and Offer, key binding, owner and conversation in private storage. IDs MUST be unique across conversations. Never send a conversation identifier to the provider. For zero retention use inline completion only.

## Callback

POST the canonical signed Receipt bytes to the paired origin at `/acp/extensions/v1/return`. Use the v1 transport constraints including bearer authentication, no redirects, no cookies, no caching and the same body limit. Authenticate the subscription before reading the body. A subscription can select a local journal scope. The signed grant ID selects a reservation inside that scope. Unknown or conflicting bindings MUST fail closed.

Verify the issuer against the authenticated subscription and current trusted key, then verify the stored offer, grant and returned receipt as in v1. Check the expected output contract before use. In one durable commit record the receipt and make a scoped conversation delivery pending. An identical duplicate MUST reuse that commit. Send a signed v1 Ack to the original provider endpoint after commit. Service the Ack independently of the callback to avoid deadlock.

| Callback response | Meaning |
| --- | --- |
| 204 | Receipt committed and signed Ack accepted |
| 400 | Invalid or unbound receipt |
| 403 | Subscription not authorized |
| 503 | Temporarily unavailable or Ack unconfirmed |

Never use an HTTP callback response to delete a retained result. Only a valid signed Ack or expiry permits removal. Retry transient failures with bounded backoff inside the retention window. After interruption resume from the same grant by signed Fetch or by retrying Ack from a committed receipt. Never issue a replacement grant for recovery.

## Local delivery

Keep conversation acknowledgement separate from the peer Ack. Append with the grant ID as the destination idempotency key, then record local completion. For a composite reply use one stable workflow key and preserve the per-step receipt bindings. A home without push support MAY read its pending inbox on reconnect. A host that cannot append to a conversation cannot promise delivery while offline.

For dependent steps resolve a capability locally after projecting the approved fields of verified predecessors. Reauthorize the resulting disclosure, pin the selected operation for recovery, and require a fresh explicit approval for each write on its exact terms. Failed dependencies block their descendants. A partial reply MAY contain published successes and terminal statuses. Do not publish uncertainty as completion. These are local plan rules. Neither a plan nor a gateway claim of verification substitutes for a peer signature.

## Run the binding

Run `make signed-check` from the repository. The Python peer reads retained receipts using `returns(account)` and sends a signed callback over loopback. The TypeScript home uses `start` to reserve and submit. Treat its response as unverified. For inline results use `resume` with the original options and response. For pending work use `receiveReturn` after authenticating the paired subscription, or recover with `resume`. Drain `deliveries()` in the authorized scope with `load(id)` and call `delivered(id)` only after destination confirmation. Keep the home database private and apply a separate local deletion policy. The provider retention interval governs only the provider copy.

## Independent audit

For an authorized local audit, pass the three signed envelopes to Python `verify_execution` with the expected home, issuer, skill and grant ID from the reservation and public keys from the trusted directory. Never trust a key supplied inside the evidence. The verifier checks signatures and digest links without either private key. Compare the returned fields to the application output and apply the application contract before use. The envelopes may contain private inputs. Keep them inside the authorized boundary. This audit attributes a statement to a key and cannot prove execution quality, human presence or data erasure.
