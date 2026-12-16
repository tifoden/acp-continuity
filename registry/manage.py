"""Build a reviewable directory. CI never follows contributor-supplied URLs."""
import argparse
import http.client
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / "src"))
from acp_continuity import registry as r, transport, wire as w
from acp_continuity.client import _skills


def read_proof(response):
    """Check the original field lines before http.client consumes the body."""
    headers = response.headers
    w.check(response.status == 200)
    types = headers.get_all("Content-Type", [])
    w.check(len(types) == 1 and "," not in types[0])
    w.check(headers.get_content_type() == "application/json")
    encodings = headers.get_all("Content-Encoding", [])
    w.check(
        not encodings
        or (len(encodings) == 1 and encodings[0].strip().lower() == "identity")
    )

    lengths = headers.get_all("Content-Length", [])
    transfers = headers.get_all("Transfer-Encoding", [])
    w.check(
        not transfers
        or (len(transfers) == 1 and transfers[0].strip().lower() == "chunked" and response.chunked)
    )
    declared = None
    if lengths:
        w.check(len(lengths) == 1 and not transfers)
        size = lengths[0].strip()
        w.check(size.isascii() and size.isdecimal())
        declared = int(size)
        w.check(declared <= w.LIMIT)
    w.check(declared == response.length)
    raw = response.read(w.LIMIT + 1)
    w.check(declared is None or len(raw) == declared)
    try:
        return w.decode(raw)
    except RecursionError:
        raise w.ProtocolError("Invalid registry proof") from None


def review(entry, trusted):
    r.validate_entry(entry)
    w.check(entry["kind"] == "provider" and entry["origin"] == trusted)
    # Only run manually after independent approval of the origin. No redirects, cookies or credentials.
    conn = http.client.HTTPSConnection(urlsplit(trusted).netloc, timeout=5)
    try:
        conn.request("GET", "/.well-known/acp-continuity.json", headers={"Accept": "application/json"})
        with conn.getresponse() as response:
            proof = read_proof(response)
    finally:
        conn.close()
    w.check(proof == {"registry": r.FORMAT, "id": entry["id"], "sha256": r.digest(entry)})
    card = transport.request(trusted, 5)
    advertised = _skills(card, trusted)
    w.check(all(s["id"] in advertised for s in entry["skills"]))
    return {"checked": datetime.now(timezone.utc).date().isoformat(), "sha256": r.digest(entry)}


def assemble():
    entries = []
    for path in sorted((ROOT / "entries").glob("*.json")):
        entry = w.decode(path.read_bytes())
        r.validate_entry(entry)
        w.check(path.stem == entry["id"])
        if entry["kind"] == "sandbox":
            w.check(path.stem in {"atlas", "index", "relay"})
        entries.append(entry)
    data = {"format": r.FORMAT, "wire": w.VERSION, "entries": entries,
            "reviewed": w.decode((ROOT / "reviews.json").read_bytes())}
    r.verify_catalog(data)
    raw = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode()
    w.check(len(raw) <= w.LIMIT)
    return raw


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--build", action="store_true")
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--proof", type=Path)
    mode.add_argument("--review", type=Path)
    cli.add_argument("--trusted-origin")
    args = cli.parse_args()
    if args.proof or args.review:
        entry = w.decode((args.proof or args.review).read_bytes())
        r.validate_entry(entry)
        if args.proof:
            print(json.dumps({"registry": r.FORMAT, "id": entry["id"], "sha256": r.digest(entry)}, indent=2))
        else:
            if not args.trusted_origin:
                cli.error("pass an independently approved public --trusted-origin")
            print(json.dumps({entry["id"]: review(entry, args.trusted_origin)}, indent=2))
    else:
        catalog = ROOT / "catalog.json"
        if args.build:
            catalog.write_bytes(assemble())
        elif catalog.read_bytes() != assemble():
            cli.error("rebuild registry/catalog.json")
        print("Registry snapshot consistent")
