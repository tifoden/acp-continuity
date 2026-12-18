"""Offline cross-language vector and transcript checks using externally pinned keys."""

import json
import sys
from pathlib import Path

from peer import (
    Ed25519PublicKey,
    InvalidSignature,
    digest,
    validator,
    verify,
)


def require(condition):
    if not condition:
        raise ValueError("Inconsistent transcript")


def validate_record(messages, keys, clock):
    bodies = []
    for envelope in messages:
        who = envelope["body"]["from"]
        bodies.append(
            verify(
                envelope, Ed25519PublicKey.from_public_bytes(bytes.fromhex(keys[who]))
            )
        )
    q, o, g, r, f, a = bodies
    require(
        [x["op"] for x in bodies]
        == ["quote", "offer", "grant", "receipt", "fetch", "ack"]
    )
    require(q["from"] != q["to"])
    for m in (q, g, f, a):
        require((m["from"], m["to"]) == (q["from"], q["to"]))
    for m in (o, r):
        require((m["from"], m["to"]) == (q["to"], q["from"]))
    require(
        o["quote"] == q["id"]
        and o["skill"] == q["skill"]
        and o["effect"] == q["effect"]
    )
    require(all(o[k] <= q["max" + k.title()] for k in ("eta", "price", "retention")))
    require(clock < g["expires"] <= o["expires"] <= clock + 120)
    require(g["terms"] == digest(o) and g["offer"] == o["id"])
    require(
        g["approved"] == (o["effect"] == "write")
        and set(g["context"]) == set(o["keys"])
    )
    require(
        r["step"] == g["step"]
        and r["price"] == o["price"]
        and r["revision"] == g["revision"]
    )
    require(
        r["request"] == digest(g) and g["id"] == r["grant"] == f["grant"] == a["grant"]
    )
    require(a["receipt"] == r["id"] and a["digest"] == digest(r))


if __name__ == "__main__":
    data = json.loads(Path("../../spec/extensions/vectors.json").read_text())
    validator.validate(data["plan"])
    validate_record(data["messages"], data["publicKeys"], data["clock"])
    data["messages"][3]["body"]["output"]["text"] = "altered"
    try:
        validate_record(data["messages"], data["publicKeys"], data["clock"])
    except InvalidSignature:
        print(
            "PASS Python verified six Node signatures, correlations and tamper rejection"
        )
    else:
        sys.exit("Modified output passed")
