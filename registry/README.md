# Provider registry

The registry is an optional offline directory for ACP Continuity 0.1. A home can look up a skill, locale and effect before comparing live offers. An entry describes what a service claims to support. The home controls account linking, permitted origins, credentials, skills and memory disclosure.

The [bundled catalog](catalog.json) includes simulated providers for testing. The [example provider](example.json) uses a reserved documentation domain and is outside the catalog. Never send it credentials.

## Inspect a snapshot

From the repository root with Python 3.11 or newer, run these offline checks.

```sh
python3 -B registry/manage.py --check
python3 -B registry/test_registry.py
PYTHONPATH=src python3 -B -m acp_continuity.registry registry/catalog.json \
  --sandbox --skill org.example.places.search.v1 --locale en --effect read
```

The installed Python package also supplies `acp-registry`. Omit `--sandbox` to exclude simulated entries. With no active matching providers, a search returns `[]`. A query sends no network traffic. Use `--sha256` with an expected lowercase SHA-256 of **the exact catalog file bytes** obtained independently from a trusted release or your operator. Even a whitespace change fails that check. A file and a digest from the same untrusted source do not authenticate each other.

## Submit a provider on GitHub

1. Copy [example.json](example.json) to `registry/entries/<id>.json` in your fork. Use a unique lowercase slug and a public HTTPS origin you operate. Replace every illustrative field. The filename stem must equal the ID. Do not include credentials, contact details, prompts, user data or internal URLs.
2. Check the [entry schema](entry.schema.json) and generate the domain proof below. The Python validator additionally enforces printable names, unique skill IDs and the sandbox ID-to-origin binding. Use integer literals for prices and estimates.
3. Publish the generated object at `/.well-known/acp-continuity.json` on that exact origin. Serve your public A2A card at `/.well-known/agent-card.json`. Both must return HTTP 200 and JSON without authentication or redirects. The card must advertise the pinned ACP interface and every listed skill.
4. Open a [pull request](https://github.com/tifoden/acp-continuity/pulls) with the entry, links to public skill contracts and synthetic interoperability evidence. Describe supported locales, effects, context, retention and pricing. Leave the review record and snapshot regeneration to maintainers. The catalog check will fail until a maintainer supplies a matching review for the new provider.

```sh
python3 -B registry/manage.py --proof registry/example.json
```

For a real submission, replace the example path with the new entry path. Serve the proof as UTF-8 JSON up to 1 MiB with one `Content-Type: application/json` header and no compression. Omit `Content-Encoding` or send a single `identity` value. If you send `Content-Length`, supply one decimal byte count matching the body and omit `Transfer-Encoding`. Chunked responses are accepted without a length header.

The public proof has precisely these fields.

```json
{
  "registry": "acp-registry/1",
  "id": "library-guide",
  "sha256": "b09c5cd0567d954fae5b693d5dbc77f4daa23fc2410fcacd03f83711d506d0eb"
}
```

The entry digest uses SHA-256 over the UTF-8 bytes of the validated entry serialized with Python `json.dumps(entry, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))`. Object key order and indentation do not affect this digest. Array order matters. Regenerate and republish the proof whenever the entry changes.

## Review an origin manually

**Reviewers must approve the origin independently before connecting.** Work from a trusted checkout of the review code. Inspect a plain copy of the proposed JSON separately. Never run contributor-supplied scripts, automatically fetch URLs from a PR or pass PR text to a privileged job. Keep the networked review outside CI.

Review the provider's identity, public service and contract ownership. Enforce outbound DNS and network restrictions that block private, loopback, link-local and infrastructure destinations, including after DNS changes. A syntactically valid DNS name alone cannot establish that an address is public. Use an isolated reviewer environment without production credentials.

Set `ENTRY_FILE` to the reviewed JSON path and `APPROVED_ORIGIN` to the independently approved public origin. Run this command only after manual approval.

```sh
python3 -B registry/manage.py --review "$ENTRY_FILE" --trusted-origin "$APPROVED_ORIGIN"
```

The command checks exact origin equality before making two anonymous HTTPS requests. It compares the proof with the ID and normalized entry digest, then checks the card's interface, required extension and skill IDs. The returned review records the entry digest and current UTC date. It establishes evidence of publication at that origin at review time. It cannot verify quality, retention, prices, tool permissions or continuing domain ownership. Check those claims separately.

A maintainer merges the returned object into [reviews.json](reviews.json), preserving other entries. Disregard contributor-provided review assertions. Add the review and rebuilt snapshot to the PR through a trusted maintainer commit, then require the normal repository review and test checks before merge. Review changes to entries and reviews together. If the submission changes, repeat the review. No review command publishes or modifies the snapshot automatically.

```sh
python3 -B registry/manage.py --build
python3 -B registry/manage.py --check
python3 -B registry/test_registry.py
```

The builder sorts files by filename, rejects duplicate IDs and origins and requires exactly one review per provider. Only the built-in sandbox IDs `atlas`, `index` and `relay` are accepted by this builder. Sandbox entries have no reviews. The snapshot is limited to 1 MiB. Remove a withdrawn entry and its review together, then rebuild. Revoke account access separately.

## Use the catalog without widening grants

Search requires an exact skill ID, locale and effect. A provider stops appearing on the UTC date **90 days after review**. For example, a listing is eligible on day 89 and excluded on day 90. A snapshot with an expired record can still pass integrity checks. Renew the record through the same manual review. Future dates, missing reviews and changed entry digests invalidate the catalog.

The offline helper accepts only previously linked peers with an explicit matching skill allowlist. It preserves home order, credentials and context restrictions. Sandbox entries are never routed. Use a fresh selection for each requested contract.

```python
import hashlib
from pathlib import Path
from acp_continuity import registry, wire

def eligible(snapshot_path, expected_sha256, linked_peers):
    with Path(snapshot_path).open("rb") as source:
        raw = source.read(wire.LIMIT + 1)
    if len(raw) > wire.LIMIT or hashlib.sha256(raw).hexdigest() != expected_sha256:
        raise ValueError("Untrusted catalog")
    return registry.candidates(
        wire.decode(raw), linked_peers, "acp.continuity.answer.v1", "en", "read"
    )
```

If no peer qualifies, stop. Never derive an origin, token or permission directly from the directory. Bind the eligible peers to the authenticated home account and run normal [discovery and negotiation](../spec/PROTOCOL.md). A catalog price or context list cannot replace a live offer, local policy or write approval. Review records are unsigned. An attacker able to replace both an entry and its review can recompute the digest. Pin the entire snapshot and protect the release channel.
