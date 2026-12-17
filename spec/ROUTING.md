# Bounding delegation time

The Python and TypeScript routers in this checkout support local timing controls on each `delegate` call. Existing calls still collect all responses and use the [standard ranking](PROTOCOL.md). The wire messages and provider requirements stay the same.

## Choose a policy

Suppose a lookup must finish within three seconds. Spend up to 350 ms comparing providers and leave the rest for approval and execution. Use a router with pinned origins and separate credentials for each provider.

**Python**

```python
result = router.delegate(
    "org.example.lookup.v1", {"query": "Old Town"},
    quote_timeout=0.35, total_timeout=3,
)
```

**TypeScript**

```ts
const result = await router.delegate("org.example.lookup.v1", {query: "Old Town"}, {
  quoteTimeoutMs: 350,
  totalTimeoutMs: 3000,
});
```

Both clocks start at entry to `delegate` and use monotonic time. Python accepts positive durations up to 120 seconds. TypeScript accepts integer milliseconds from 1 to 120,000.

| Setting | Behavior |
| --- | --- |
| `quote_timeout` / `quoteTimeoutMs` | One window covers discovery and proposals across all peers, including time queued for a worker. Rank fresh eligible offers received in time. Finish earlier if every peer has replied. |
| `first_acceptable` / `firstAcceptable` | Set to true to take the first fresh eligible offer. All skill, grant, context and price limits still apply. The winner may cost more or need more context than a later offer. |
| `total_timeout` / `totalTimeoutMs` | One budget covers negotiation, approval and the single acceptance. The earliest applicable cutoff wins. Set a shorter quote window to reserve time for execution. |

The router's existing per-request timeout still applies. A provider's `etaMs` is an estimate. Timing controls do not change the maximum ETA in a proposal. The Python router schedules up to `concurrency` workers. When there are more peers than workers, a short window may leave some peers uncontacted.

## Handle the outcome

* Decisions stay in configured peer order. `quote-timeout` means the window closed before a usable response was processed. `not-awaited` means another peer already qualified in first-acceptable mode. A peer may still hold an unused offer until expiry.
* If no eligible offer arrives before the quote cutoff, handle Python `NoMatch` or TypeScript `no-route`. If the total budget expires before acceptance, handle `DeadlineExceeded` or `deadline`. No workload was sent in either case.
* Once acceptance starts, a timeout, lost reply or invalid result leaves the outcome unconfirmed. Catch `OutcomeUnknown` or `uncertain`. Preserve the provider origin, offer ID and acceptance message ID. Reconcile with the provider before taking further action. The router never retries or sends the workload to a second provider.

Timeouts bound the caller's wait. Closing a socket cannot undo an operation. An OS resolver or a user approval callback can still finish later. With a total budget, Python runs approval on a worker thread and ignores a late answer. Use thread-safe callbacks and close any outstanding UI when the call ends. In Node, keep approval asynchronous so the event loop can run timers. Synchronous CPU work and runtime scheduling can delay timeout delivery. The router checks the budget again before accepting.

## HTTP interoperability

Send bare `application/json` for agent cards and `application/a2a+json` for ACP messages. Both SDKs also accept a single case-insensitive UTF-8 charset, including `charset="UTF-8"`. They reject other parameters, repeated charsets and repeated Content-Type headers. A malformed response to an acceptance is an unconfirmed outcome.

## Reproduce locally

The tests use loopback HTTP, with a peer that withholds a card, proposal or acceptance response. They also check late approval, invalid headers and which providers received the workload.

```sh
PYTHONPATH=src python3 -B -m unittest discover -s tests -p 'test_routing.py' -v
cd sdk/typescript
npm ci
npm test
npm run test:interop
```
