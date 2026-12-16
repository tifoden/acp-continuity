# Synthetic interoperability contracts

These are local test profiles. Use disposable loopback accounts, synthetic data and no live connectors. IDs identify different contracts. A single implementation can support a subset. Only the message bodies, cards and HTTP binding cross a network.

## Provider probe and direct pairing

| Setting | Required fixture value |
| --- | --- |
| Advertised skill | `org.example.lookup.v1` |
| Locale and effect | `en` and `read` |
| Quote | 0 USD micros, 0 retention seconds, 100 ms estimate, empty `requiredContext` |
| Handler | Return `{"value": input.query}` for a string query, preserving Unicode |
| Unavailable skill | Decline `org.example.unavailable.v1` with reason `skill` |
| Impossible estimate | Decline `maxEtaMs = 0` with reason `latency` |

For this fixture the caller sends exactly one string field named `query`, with context `{}`. The only output field is `value`. A home using this contract must check exact string equality between `output.value` and `input.query`. A different value or extra output field gives an unconfirmed outcome. The local adapter reports `uncertain`. The caller must reject a quote requiring nonempty context. For portable test vectors, limit the query to 4,000 Unicode code points so the encoded response fits. This test bound does not change the wire body limit. Preserve code points without normalizing. The optional locale refusal case requests `en-US` and expects a decline with reason `locale`. Do not advertise `en-US` on this fixture. A response must fit the profile's body limit.

Two opaque, distinct bearer tokens identify different accounts on the same provider. Grant each access to the fixture. For the local probe, use at least 16 and at most 4096 token characters from the bearer alphabet. Prefer unpadded random base64url. A denial for account B must leave A's unexpired offer usable. Reusing that offer after A succeeds must fail, even if the request ID changes.

Use HTTP 401 for missing authentication, 400 for invalid requests (including excess context), 404 for foreign or spent offers, 413 for oversized bodies and 415 for unsupported media types. These are fixture expectations. The HTTP status must match the error code. Diagnostic text and reasons are provider-specific. The probe varies the lookup string on each run.

## Home routing simulation

| ID | Effect | Input | Eligible context | Output |
| --- | --- | --- | --- | --- |
| `org.example.route.read.v1` | `read` | `{"query":"…"}` | `district` and optionally `style` | `{"ticket":"…"}` |
| `org.example.route.write.v1` | `write` | `{"query":"…"}` | `district` | `{"ticket":"…"}` |

Both local simulation skills use `en-US`. Each shown field is a string. A ticket is a fresh lowercase UUIDv4. Input, context and output have no extra fields. Only the context keys selected in the offer are sent. A write simulates a consequential action with a test approval callback and creates no external resource. Compare eligible terms using the baseline ordering. A disconnected acceptance or mismatched receipt must retain the selected origin, offer ID and acceptance message ID.
