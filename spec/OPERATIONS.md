# Preventing duplicate work across offers

The [wire profile](PROTOCOL.md#5-acceptance-completion-and-recovery) consumes one offer once. A second valid offer can reach the same handler. The optional Python [operation guard](../src/acp_continuity/operations.py) lets one provider recognize the same business request across offers and restarts. The protection covers workers sharing **one durable local SQLite file**, a stable secret and a stable principal mapping.

## Adopt it for one skill

Publish a new version of the skill whose input requires `operationId`. The ID is an absolute expiry in Unix seconds, a dot and a lowercase UUIDv4. The home creates it once per intended action, persists it before sending and keeps it unchanged for reconciliation. Use a window longer than the expected execution time and shorter than the advertised retention limit. Keep clocks synchronized. Changing any part of the ID creates a different operation.

This loopback example uses the Python SDK in this checkout. Its local handler only records a call in memory.

```python
from pathlib import Path
from secrets import token_bytes, token_urlsafe
from tempfile import TemporaryDirectory

from acp_continuity import Peer, Policy, Provider, Router, Skill, serve
from acp_continuity.operations import OperationGuard, new_operation_id

name = "org.example.reserve.v2"
calls = []

def reserve(data, context):
    # Validate the complete business input before contacting the connector.
    if data.keys() != {"operationId", "seat"} or data["seat"] != "B4":
        raise ValueError("Invalid seat")
    calls.append(data["seat"])
    return {"reserved": True}

with TemporaryDirectory() as directory:
    path = Path(directory) / "operations.sqlite"
    secret, token = token_bytes(32), token_urlsafe(32)
    guard = OperationGuard.create(path, secret=secret)  # once at provisioning
    skill = Skill(name, "Reserve a seat", reserve, effect="write", retention_s=600)
    provider = Provider("Seats", [guard.protect(skill)], {token: "alice"},
                        grants={"alice": [name]})
    key = new_operation_id(valid_for_s=300)
    request = {"operationId": key, "seat": "B4"}
    with serve(provider) as origin:
        home = Router([Peer(origin, token)], allow_loopback=True)
        # Fixed authorization for this local fixture. Use a trusted UI for real writes.
        result = home.delegate(
            name, request, policy=Policy(effect="write", max_retention_s=600),
            approve=lambda a: a.provider == origin and a.offer["skill"] == name
            and a.input == request and not a.context,
        )
        assert result.output == {"reserved": True}
    reopened = OperationGuard(path, secret=secret)
    scope = {"principal": "alice", "skill": name, "operation_id": key}
    assert reopened.status(**scope).state == "completed"
    assert calls == ["B4"]
```

Use a dedicated private directory in production. Provision the database once. Load the same high-entropy secret from separate protected storage for every worker. Missing files and mismatched secrets fail closed. Never initialize a replacement after a storage error. Restoring an older copy, inconsistent account aliases, or workers using separate files can all reopen a duplicate path.

## What happens after acceptance

After normal offer and authorization checks, the guard commits an `in_progress` claim using `BEGIN IMMEDIATE` before calling the handler. The transaction closes before any external I/O. A keyed SHA-256 digest scopes the record to the authenticated principal, versioned skill and entire operation ID. A second digest covers the locale, effect, price, input and disclosed context. Object key order is ignored. List order, Unicode spelling and Python JSON number representations matter. These digests are local and require no cross-language canonicalization.

A repeated operation never invokes the handler again. A changed payload under the same scope is a conflict. Both raise `OperationBlocked` locally. The reference provider masks handler exceptions as HTTP 502, which the router surfaces as `OutcomeUnknown`. Reusing the original **offer** still yields HTTP 404. No result is replayed, and no wire fields or status endpoint are added.

## Reconcile an uncertain response

Stop automatic retries and failover. Keep the home-side origin, offer ID, acceptance message ID and operation ID. A trusted provider operator can call `guard.status(**scope)` using an independently authenticated principal. Keep this lookup private.

| Local state | Meaning and next step |
| --- | --- |
| `in_progress` | A committed claim may still be running or may have been interrupted. Quiesce affected workers before investigating. |
| `unknown` | The handler raised or returned an invalid envelope. Check the downstream system for a possible effect. |
| `completed` | The handler returned a wire-valid output or an operator confirmed completion. Validate the business outcome independently if needed. Delivery is unconfirmed until the home verifies a result. |
| `not_applied` | An operator confirmed absence of the effect. This key stays blocked. A new action requires a new decision and approval. |
| `None` | No retained record. This can also mean expiry or an incorrect scope. Absence cannot establish that the action never happened. |

After stopping affected workers and obtaining authoritative evidence, record a decision with e.g. `guard.resolve(**scope, expected="unknown", outcome="completed")`. Only the observed `unknown` or `in_progress` state can transition to `completed` or `not_applied`. A concurrent change or expiry blocks the update. Resolution never runs the handler. If the evidence is inconclusive, leave the record unresolved. Use downstream idempotency and reconciliation APIs where possible. A SQLite commit cannot atomically commit an external effect or guarantee exactly-once delivery.

## Retention

The ledger stores keyed digests, state, expiry, a secret verifier and a clock high-water mark. It stores no raw subject, key, request, output, token or exception text. Treat digests as sensitive metadata. The guard requires positive negotiated retention and checks that the ID expires within that window. An operation that outlives its window can lose its status even if the connector ran.

Every transaction prunes expired rows. Expired keys stay invalid after deletion, including after an observed clock rollback. Run `guard.prune()` on a timer during idle periods. Leave sufficient margin for scheduling delays, journals, snapshots and backups under the declared retention policy. There is no cleanup daemon. Decline the skill if the complete storage lifecycle cannot meet the offer. The handler and any logs must independently honor the [retention terms](PROTOCOL.md).

## Reproduce

```sh
PYTHONPATH=src python3 -B -m unittest discover -s tests -p 'test_operations.py' -v
```

The [tests](../tests/test_operations.py) cover 64 concurrent attempts with a single offer, a baseline pair of fresh offers, 64 fresh offers across four guarded providers, process interruption, HTTP routing, conflict detection, expiry and operator recovery. The test fixtures have no external side effects.
