# ACP Continuity 0.1 interoperability kit

For a new implementation start with the [baseline](BASELINE.md). Check callers with the [home harness](home/README.md) and run `make matrix` for the two-language exchange tests.

Use the [protocol](PROTOCOL.md) to implement either side. Use this kit to check what crosses the network. A provider in another language can run the same checks without installing an ACP SDK.

| File | Purpose |
| --- | --- |
| [openapi.json](openapi.json) | OpenAPI 3.1.1 contract for public discovery and authenticated direct messages |
| [profile.schema.json](profile.schema.json) | JSON Schema 2020-12 for complete HTTP bodies and individual operations |
| [fixtures/](fixtures/) | Seven complete example bodies and a portable set of 42 rejection cases |
| [conformance.py](conformance.py) | Independent fixture validator and HTTP probe, with an optional launcher for the reference provider |

Run all commands from the repository root. Python 3.11 or newer and `jsonschema` are sufficient for the probe. The examples use `uv` to isolate test dependencies.

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --reference
uv run --no-project --python 3.13 --with openapi-spec-validator==0.8.5 openapi-spec-validator spec/openapi.json
```

The first command checks the fixtures, starts a disposable loopback server with two accounts, exercises it over HTTP and shuts it down. Omit `--reference` to validate only the local fixtures.

```text
PASS  7 golden bodies and 42 negative vectors
PASS  15 HTTP exchanges, account isolation checked
```

Pass `--check-charset` with `--reference` or `--origin` to add one proposal whose UTF-8 bytes declare a different encoding. This optional check expects HTTP 415. All runs validate the full response media type. See [timing controls](ROUTING.md), [operation recovery](OPERATIONS.md) and the [skill contract example](../examples/contracts/).

For a fresh implementation, download the [specification-only ZIP](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip) and [SHA-256](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256). It includes the wire rules, OpenAPI, schemas, seven example bodies and local test contracts. Share only the extracted packet with the implementer. Freeze their source before giving them the executable tests. Use `python3 -B spec/bundle.py` to build the same packet locally.

## Test another provider

**Use a dedicated test deployment.** The probe submits malformed messages and intentionally tries to spend a read-only offer twice. Provision a disposable skill with no connector access, side effects, charges or retention.

| Setting | Required fixture value |
| --- | --- |
| Advertised skill | `org.example.lookup.v1` |
| Locale and effect | `en` and `read` |
| Quote | 0 USD micros, 0 retention seconds, 100 ms estimate, empty `requiredContext` |
| Handler | Return `{"value": input.query}` for a string query, preserving Unicode |
| Unavailable skill | Decline `org.example.unavailable.v1` with reason `skill` |
| Impossible estimate | Decline `maxEtaMs = 0` with reason `latency` |

Supply `ACP_TEST_TOKEN` through your environment's secret manager. For the account-isolation check, also supply `ACP_TEST_OTHER_TOKEN` for a **different** account on the same provider. Grant both accounts access only to this fixture. The probe explicitly reports a skipped isolation check if the second token is absent.

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --origin https://provider.example
```

Replace the reserved example origin with your test origin. Use no path or trailing slash. HTTP is permitted only with `--allow-loopback` and a literal `127.0.0.1` or `[::1]` host. The probe uses direct connections and a five-second socket timeout. It never follows a URL from a card or redirect. It sends credentials only on authenticated POST requests and prints no live bodies or credentials.

The live checks cover discovery at the pinned origin, missing authentication, incompatible version, missing extension, premature input, mixed parts, invalid integer type, skill and latency refusals, extra context, cross-account redemption, success and replay with a new message ID. The [fixture contract](contracts/fixtures.md) specifies exact HTTP error codes. The probe changes the query on each run and verifies its complete echo, response IDs, offer lifetime and terms. The exit code is nonzero on failure. A pass covers this draft's read-only fixture. Test write approvals, concurrent execution, real connector access and data-handling guarantees separately.

## Implement a validator

Keep the OpenAPI document, schema and fixture paths together so relative references resolve. For a known direction validate the matching definition directly.

| Body | Reference relative to this directory |
| --- | --- |
| GET success | `profile.schema.json#/$defs/Card` |
| POST request | `profile.schema.json#/$defs/Request` |
| POST success | `profile.schema.json#/$defs/Reply` |
| Error | `profile.schema.json#/$defs/Error` |

The schema root accepts a union for tools that inspect arbitrary bodies. Individual operations live under `$defs/Propose`, `$defs/Offer`, `$defs/Decline`, `$defs/Accept` and `$defs/Result`. They validate the object at `/message/parts/0/data`. Enforce byte limits and duplicate-key rejection during parsing. Verify origins, message correlation, authorization, budgets and offer lifetimes in code. JSON Schema treats an integral decimal such as `1.0` as an integer. Emit integer-valued protocol fields with integer literals for portability.

## Port the test vectors

Use [card](fixtures/card.json) with origin `https://provider.example` and a fixed Unix clock of `1700000000`. The valid path is [propose](fixtures/propose.json) → [offer](fixtures/offer.json) → [accept](fixtures/accept.json) → [result](fixtures/result.json). The alternative response to that proposal is [decline](fixtures/decline.json). [Error](fixtures/error.json) is a separate HTTP 400 body. Historical timestamps and IDs are intentional. Generate new IDs and live offers for network tests.

For each entry in [negative.json](fixtures/negative.json), start from a fresh copy of all golden bodies. Select the named `fixture`, append `.json` to locate it, and set the member at the JSON Pointer `pointer` to `value`. All parents already exist. A `shape` case must fail its direction-specific schema. A `binding` case must pass schema validation and fail when evaluated against the other messages, known origin or fixed clock.

The contract uses [A2A 1.0 direct messages](https://a2a-protocol.org/latest/specification/), [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) and [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html).
