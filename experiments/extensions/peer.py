"""Loopback-only synthetic provider. No imports from ACP implementations."""

import base64
import hashlib
import hmac
import json
import os
import sqlite3
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from jsonschema import Draft202012Validator

SCHEMA = json.loads(
    Path(os.environ.get("SPEC", "../../spec/extensions/schema.json")).read_text()
)
validator = Draft202012Validator(SCHEMA)
PATH = "/acp/extensions/v1"
FEATURES = ["negotiation", "policy", "workflow", "receipt", "delivery"]


def canonical(x):
    return json.dumps(
        x, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False
    ).encode()


def digest(x):
    return hashlib.sha256(canonical(x)).hexdigest()


def signed(body, key):
    signature = key.sign(b"ACP-EXT-1\n" + canonical(body))
    value = {
        "body": body,
        "sig": base64.urlsafe_b64encode(signature).decode().rstrip("="),
    }
    validator.validate(value)
    return value


def verify(value, key):
    validator.validate(value)
    key.verify(
        base64.urlsafe_b64decode(value["sig"] + "=="),
        b"ACP-EXT-1\n" + canonical(value["body"]),
    )
    return value["body"]


def uid():
    return str(uuid.uuid4())


class Provider:
    def __init__(self, config, db):
        self.config = config
        self.name = config["name"]
        self.key = Ed25519PrivateKey.from_private_bytes(
            bytes.fromhex(config["private"])
        )
        self.db = db
        db.executescript("""
          CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY,account TEXT,body TEXT,expires INTEGER);
          CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY,account TEXT,offer TEXT UNIQUE,request TEXT,rid TEXT,digest TEXT,body TEXT,until INTEGER);
        """)

    def handle(self, account, b, now):
        db = self.db
        db.execute(
            "UPDATE results SET body=NULL WHERE until<=? AND body IS NOT NULL", (now,)
        )
        db.execute("DELETE FROM offers WHERE expires<=?", (now,))

        def reply(op, **kw):
            return signed({"op": op, "from": self.name, "to": account, **kw}, self.key)

        kind = b["op"]
        if b["from"] != account or b["to"] != self.name:
            return 403, None
        if kind == "quote":
            policy = self.config["accounts"][account]
            terms = {"price": self.config["price"], "eta": 50, "retention": 60}
            if (
                b["skill"] not in policy["skills"]
                or {
                    "org.example.lookup.v1": "read",
                    "org.example.note.v1": "write",
                }.get(b["skill"])
                != b["effect"]
                or any(v > b["max" + k.title()] for k, v in terms.items())
            ):
                return 200, reply("decline", quote=b["id"])
            offer = reply(
                "offer",
                id=uid(),
                quote=b["id"],
                skill=b["skill"],
                effect=b["effect"],
                **terms,
                keys=["region"],
                expires=now + 90,
            )
            o = offer["body"]
            db.execute(
                "INSERT INTO offers VALUES(?,?,?,?)",
                (o["id"], account, canonical(o), o["expires"]),
            )
            return 200, offer
        if kind not in ("grant", "fetch", "ack"):
            return 400, None
        gid = b["id"] if kind == "grant" else b["grant"]
        prior = db.execute(
            "SELECT account,request,rid,digest,body FROM results WHERE id=?", (gid,)
        ).fetchone()
        if prior:
            owner, request, rid, checksum, raw = prior
            if owner != account:
                return 404, None
            if kind == "ack":
                if b["receipt"] != rid or b["digest"] != checksum:
                    return 409, None
                db.execute("UPDATE results SET body=NULL WHERE id=?", (gid,))
                return 204, None
            if kind == "grant" and digest(b) != request:
                return 409, None
            return (200, json.loads(raw)) if raw else (410, None)
        if kind != "grant":
            return 404, None
        if b["expires"] <= now:
            return 410, None
        row = db.execute(
            "SELECT body FROM offers WHERE id=? AND account=?", (b["offer"], account)
        ).fetchone()
        if not row:
            return 404, None
        o = json.loads(row[0])
        write = o["effect"] == "write"
        field = "text" if write else "query"
        if (
            o["skill"] not in self.config["accounts"][account]["skills"]
            or b["terms"] != digest(o)
            or b["expires"] > o["expires"]
            or b["approved"] != write
            or b["context"] != {"region": "EU"}
            or set(b["input"]) != {field}
        ):
            return 403, None
        if db.execute("SELECT 1 FROM results WHERE offer=?", (o["id"],)).fetchone():
            return 409, None
        # BEGIN IMMEDIATE serializes the check, synthetic effect and receipt.
        output = {"saved" if write else "text": b["input"][field]}
        receipt = reply(
            "receipt",
            id=uid(),
            grant=gid,
            step=b["step"],
            request=digest(b),
            price=o["price"],
            revision=b["revision"],
            output=output,
            completed=now,
        )
        r = receipt["body"]
        db.execute(
            "INSERT INTO results VALUES(?,?,?,?,?,?,?,?)",
            (
                gid,
                account,
                o["id"],
                digest(b),
                r["id"],
                digest(r),
                canonical(receipt),
                now + o["retention"],
            ),
        )
        return 200, receipt


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, status, value=None):
        raw = canonical(value) if value else b""
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        p = self.server.peer
        if self.path != PATH:
            return self.send(404)
        self.send(200, {"version": 1, "issuer": p.name, "features": FEATURES})

    def do_POST(self):
        p = self.server.peer
        if self.path != PATH:
            return self.send(404)
        header = self.headers.get("Authorization", "")
        matches = [
            (name, a)
            for name, a in p.config["accounts"].items()
            if hmac.compare_digest(header.encode(), ("Bearer " + a["token"]).encode())
        ]
        if len(matches) != 1:
            return self.send(403)
        account, a = matches[0]
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if (
                not 0 < n <= 65536
                or self.headers.get_content_type() != "application/json"
                or self.headers.get("Transfer-Encoding")
                or self.headers.get("Content-Encoding", "identity") != "identity"
            ):
                return self.send(400)
            raw = self.rfile.read(n)
            value = json.loads(raw.decode(), parse_float=lambda x: None)
            if (
                raw != canonical(value)
                or not validator.is_valid(value)
                or "sig" not in value
            ):
                return self.send(400)
            body = verify(
                value, Ed25519PublicKey.from_public_bytes(bytes.fromhex(a["public"]))
            )
        except InvalidSignature:
            return self.send(403)
        except (KeyError, ValueError, RecursionError, TypeError):
            return self.send(400)
        with p.db:
            p.db.execute("BEGIN IMMEDIATE")
            response = p.handle(account, body, int(time.time()))
        # Exercise asynchronous delivery even if the fixture finishes immediately.
        if (
            p.config.get("deferWrites")
            and body["op"] == "grant"
            and body["approved"]
            and response[0] == 200
        ):
            return self.send(202)
        self.send(*response)


if __name__ == "__main__":
    config = json.loads(sys.stdin.readline())
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.peer = Provider(config, sqlite3.connect(config["file"]))
        print(server.server_port, flush=True)

        def sweep():
            with server.peer.db:
                server.peer.db.execute(
                    "UPDATE results SET body=NULL WHERE until<=? AND body IS NOT NULL",
                    (int(time.time()),),
                )

        server.service_actions = sweep
        server.serve_forever()
