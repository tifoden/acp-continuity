# Inventory lookup with optional workload disclosure

Run a complete home and provider on loopback, using the Python SDK in this checkout. The inventory is local. No model, connector account, registry or external network is required.

```sh
PYTHONPATH=src python3 -B examples/contracts/catalog.py
PYTHONPATH=src python3 -B -m unittest discover -s tests -p 'test_contracts.py' -v
```

The [example](catalog.py) asks whether `COAT-1` and `HAT-2` are in stock. Its fixed consent callbacks authorize only this demonstration. In a product, show the candidate origins and range to the user before discovery, then show the selected destination, terms and exact request before acceptance. Keep peer configuration and consent decisions under trusted home control.

## Three separately registered skills

Every provider can publish the same static skills in its agent card. Each agreement is read-only, English, free and requires an empty context. The example's ETA values are configured estimates.

| Skill ID | Permitted SKU count | Input schema | Estimated latency |
| --- | --- | --- | --- |
| `org.example.inventory.v1` | 1–64 | `Input` | 700 ms |
| `org.example.inventory.small.v1` | 1–8 | `SmallInput` | 120 ms |
| `org.example.inventory.batch.v1` | 9–64 | `BatchInput` | 700 ms |

The default `lookup(peers, request, approve=review)` uses the generic contract for every size. Passing `share_band=consent` requests permission to disclose one coarse size range to all listed candidates. The callback receives the skill, minimum, maximum and potential destinations. Only a literal `True` allows discovery. Declining stops the operation. An unavailable band produces no match. The home never switches to another contract on its own.

The optional band lets providers quote different terms before seeing the items. Every candidate contacted can infer the topic and, when authorized, the size range, even if it loses or the user declines the final transfer. Activity timing can reveal more. Keep the generic ID for sensitive work. Adding more buckets can narrow anonymity and fragment interoperability. Never construct an ID from the actual count, a product code or another user value. No extra protocol field is involved.

## Validation boundaries

1. The home freezes the request and checks the contract before any network traffic. The proposal contains ordinary policy fields and the selected skill ID. Only the approved winner receives the item list.
2. The provider checks the selected band's bounds and rejects extra fields or context before invoking its local stock function.
3. Both sides check that each requested item has exactly one Boolean availability flag and that no unrequested item appears. A wire-valid answer with the wrong products is an unconfirmed outcome. Preserve its origin, offer ID and acceptance message ID. Do not retry automatically.

The [JSON Schema](catalog.schema.json) uses Draft 2020-12. Its root is a test tuple. Apply the appropriate `$defs` input, `Context` and `Output` separately in an integration. The Python example enforces the constraints locally without a schema library and checks equality of requested and returned SKU sets across messages. Pin the contract locally and disable remote reference fetching. Validation checks structure and correspondence. It cannot prove inventory accuracy or enforce the provider's behavior.

**Retention.** The default home policy accepts only zero seconds of post-execution user-content retention. A provider that keeps item lists in application logs, monitoring, caches or downstream systems must decline or offer a disclosed longer period. A zero-second offer does not erase proposal metadata observed by other peers. The [separate operation guard](../../spec/OPERATIONS.md) requires positive retention and is deliberately absent from this example.

These are illustrative IDs under `org.example`. Use a namespace you control for deployment and a new major version for incompatible semantics. See [publishing a contract](../../docs/CONTRACTS.md).
