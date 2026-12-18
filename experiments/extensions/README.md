# Extension interoperability lab

Run from the repository root with Node 24, npm and uv. No ACP SDK, Router, service login or external model is used. The fixtures launch Python HTTP providers on ephemeral loopback ports and a Node home. Only the public JSON Schema and test vectors are shared between the languages.

```sh
make extensions
```

Start an independent implementation with the [public packet](https://tifoden.github.io/acp-continuity/wire/acp-extensions-v1.zip) or [normative text](../../spec/extensions/README.md). The packet includes the schema, signed examples and license. The generator and drivers live here separately. To rebuild examples locally, run `python3 build_schema.py` and `node vectors.mjs` from this directory. Never use the fixed example keys for real traffic.

## Check your provider

Expose the public fixture contract at the extension path. Use a dedicated synthetic account. Configure a zero-price read, region as the sole required key, positive retention up to 60 seconds and an ETA at most 5000 ms. This probe sends a fixed public query, verifies a signed response, fetches it, deduplicates it, acknowledges delivery and checks that it is no longer retrievable.

Run `node probe.mjs < /private/path/probe.json` **from this directory** after installing dependencies. Protect the input file and keep it outside the repository. The JSON object contains these fields.

| Field | Meaning |
| --- | --- |
| origin | Exact trusted HTTPS origin without trailing slash, or HTTP on 127.0.0.1 for local tests |
| name, home | Pinned provider and caller key IDs |
| token | Short-lived synthetic account bearer token |
| privatePem | Caller Ed25519 PKCS#8 private key in PEM format |
| publicPem | Provider Ed25519 SPKI public key in PEM format |

Register the caller public key at the provider before running. Never share private keys in a report. For a fixture provider, `peer.py` takes a single JSON line on stdin with name, file (private SQLite path), price, private (32-byte Ed25519 seed in hex), and accounts keyed by caller ID. Each account has token, public (raw public key in hex) and skills (array of skill IDs). The server prints its loopback port. See [interop.mjs](interop.mjs) for setup with temporary keys.

## Scope

The full run compares two instances of the same Python provider, verifies that the nonwinner has no execution records, exercises a dependent synthetic write and exercises a lost result followed by recovery. It also restarts the provider and reopens the home journal after a lost acknowledgment. Python also checks the six signed Node vectors. These are project-maintained tests. No external vendor adoption or human approval is inferred. Approval in the test is a callback. Replace it with authenticated review and enforce current account and thread grants.

This is a direct, synchronous example. The home provides explicit polling and acknowledgment functions. A host must persist its pending bindings, apply deadlines and resume them. The home restores signed bindings from SQLite using independently supplied credentials. It verifies the stored signed receipt again before acknowledgment. The host must schedule recovery and enforce a retention policy on its own journal. Logical deletion does not establish physical erasure. Use protected storage for real data and place the loopback fixture outside production.
