"""Offline registry client. Suggestions may narrow an existing grant, never create one."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable
from urllib.parse import urlsplit

from . import wire as w
from .client import Peer
from .transport import verify_origin

FORMAT = "acp-registry/1"
SLUG = re.compile(r"[a-z][a-z0-9-]{1,62}")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")


def digest(value: w.Json) -> str:
    raw = json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def validate_entry(entry: w.Json) -> None:
    w.check(type(entry) is dict and set(entry) == {"id", "kind", "origin", "name", "skills"})
    w.check(isinstance(entry["id"], str) and SLUG.fullmatch(entry["id"]))
    name = entry["name"]
    w.check(isinstance(name, str) and name.isprintable() and name == name.strip() and 0 < len(name) <= 80)
    origin = entry["origin"]
    verify_origin(origin)
    host = urlsplit(origin).hostname or ""
    w.check(HOST.fullmatch(host) and len(host) <= 253)
    if entry["kind"] == "sandbox":
        w.check(origin == "https://" + entry["id"] + ".example")
    else:
        w.check(entry["kind"] == "provider" and not host.endswith((".example", ".test", ".invalid", ".local", ".localhost")))
    skills = entry["skills"]
    w.check(type(skills) is list and 1 <= len(skills) <= 100)
    seen = set()
    for item in skills:
        w.check(type(item) is dict and set(item) == {"id", "locales", "effect", "context", "priceMicros", "etaMs"})
        w.check(w.valid_id(item["id"]) and item["id"] not in seen)
        seen.add(item["id"])
        w.check(item["effect"] in ("read", "write"))
        w.check(type(item["context"]) is list)
        w.keys(item["context"])
        langs = item["locales"]
        w.check(type(langs) is list and 0 < len(langs) <= 100)
        w.check(all(isinstance(s, str) and w.LOCALE.fullmatch(s) for s in langs))
        w.check(len(langs) == len(set(langs)))
        for k in ("priceMicros", "etaMs"):
            w.check(type(item[k]) is int and 0 <= item[k] <= 2147483647)


def verify_catalog(data: w.Json) -> None:
    w.check(set(data) == {"format", "wire", "entries", "reviewed"})
    w.check(data["format"] == FORMAT and data["wire"] == w.VERSION)
    entries, reviews = data["entries"], data["reviewed"]
    w.check(type(entries) is list and type(reviews) is dict)
    ids, origins, live = set(), set(), set()
    for entry in entries:
        validate_entry(entry)
        key = entry["id"]
        w.check(key not in ids and entry["origin"] not in origins)
        ids.add(key)
        origins.add(entry["origin"])
        if entry["kind"] == "provider":
            live.add(key)
            review = reviews.get(key)
            w.check(type(review) is dict and set(review) == {"sha256", "checked"})
            w.check(review["sha256"] == digest(entry))
            checked = date.fromisoformat(review["checked"])
            w.check(checked.isoformat() == review["checked"] and checked <= datetime.now(timezone.utc).date())
    w.check(set(reviews) == live)


def search(data: w.Json, skill: str, locale: str, effect: str = "read", *, sandbox: bool = False) -> list[w.Json]:
    """Exact matches only. Exclude listings 90 days after review."""
    verify_catalog(data)
    today = datetime.now(timezone.utc).date()
    matches = []
    for entry in data["entries"]:
        if entry["kind"] == "sandbox":
            if not sandbox:
                continue
        elif today >= date.fromisoformat(data["reviewed"][entry["id"]]["checked"]) + timedelta(days=90):
            continue
        if any(s["id"] == skill and locale in s["locales"] and s["effect"] == effect for s in entry["skills"]):
            matches.append(entry)
    return matches


def candidates(data: w.Json, linked: Iterable[Peer], skill: str, locale: str, effect: str = "read") -> list[Peer]:
    """Keep the home-configured order. Never use registry credentials or grant context."""
    origins = {e["origin"] for e in search(data, skill, locale, effect)}
    return [
        peer for peer in linked
        if peer.origin in origins and peer.skills is not None and skill in peer.skills
    ]


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("file", type=Path, help="Local catalog.json from a pinned release or your own directory")
    cli.add_argument("--skill")
    cli.add_argument("--locale", default="en")
    cli.add_argument("--effect", choices=("read", "write"), default="read")
    cli.add_argument("--sandbox", action="store_true", help="Include simulated providers")
    cli.add_argument("--sha256", help="Expected SHA-256 of the catalog file")
    args = cli.parse_args()
    try:
        with args.file.open("rb") as stream:
            raw = stream.read(w.LIMIT + 1)
        w.check(len(raw) <= w.LIMIT)
        if args.sha256:
            w.check(hashlib.sha256(raw).hexdigest() == args.sha256)
        data = w.decode(raw)
        verify_catalog(data)
        if args.skill:
            print(json.dumps(search(data, args.skill, args.locale, args.effect, sandbox=args.sandbox), indent=2))
        else:
            print(f"Valid {FORMAT} snapshot. {len(data['entries'])} listings. Trust is configured separately.")
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        cli.error("invalid catalog, review record or digest")


if __name__ == "__main__":
    main()
