"""Optional Extensions v1 provider for pure reads and local transactional actions."""

import base64
import hashlib
import hmac
import http.client
import json
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from jsonschema import Draft202012Validator

SCHEMA = json.loads(Path(__file__).with_name("extensions.schema.json").read_bytes())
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


@dataclass(frozen=True)
class SignedSkill:
    effect: str
    keys: tuple[str, ...]
    validate: Callable
    execute: Callable
    price: int = 0
    eta: int = 100
    retention: int = 0


def push_return(origin: str, token: str, raw: bytes, *, allow_loopback=False):
    """Send one retained receipt to a preconfigured home from a separate worker."""
    target = urlsplit(origin)
    local = allow_loopback and target.scheme == "http" and target.hostname == "127.0.0.1"
    if (
        not target.hostname
        or target.username is not None
        or origin != f"{target.scheme}://{target.netloc}"
        or (target.scheme != "https" and not local)
        or len(token) < 16
        or not token.isascii()
        or not token.isprintable()
        or len(raw) > 65536
    ):
        raise ValueError("Invalid return subscription")
    envelope = json.loads(raw)
    validator.validate(envelope)
    if envelope["body"]["op"] != "receipt" or canonical(envelope) != raw:
        raise ValueError("Expected signed receipt")
    client = http.client.HTTPConnection if local else http.client.HTTPSConnection
    conn = client(target.hostname, target.port, timeout=8)
    try:
        conn.request("POST", PATH + "/return", raw, {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
            "Cache-Control": "no-store",
        })
        response = conn.getresponse()
        if response.status not in (204, 400, 403, 503):
            raise ValueError("Unexpected callback response")
        return response.status
    finally:
        conn.close()


class SignedProvider:
    """One private SQLite database per provider identity. Supply an idle connection."""

    def manifest(self):
        return canonical({"issuer": self.name, "version": 1, "features": FEATURES})

    def returns(self, account: str, limit: int = 32):
        """Read unacknowledged receipts for a locally paired home. Never take a URL from input."""
        if account not in self.config["accounts"] or not 1 <= limit <= 256:
            raise ValueError("Invalid subscription")
        self.sweep()
        return [
            row[0]
            for row in self.db.execute(
                "SELECT body FROM results WHERE account=? AND body IS NOT NULL "
                "AND until>? ORDER BY until,id LIMIT ?",
                (account, int(time.time()), limit),
            )
        ]

    def sweep(self):
        with self.db:
            self.db.execute(
                "UPDATE results SET body=NULL WHERE until<=? AND body IS NOT NULL",
                (int(time.time()),),
            )
            self.db.execute("DELETE FROM offers WHERE expires<=?", (int(time.time()),))

    def receive(self, authorization: str, payload: bytes):
        if len(payload) > 65536:
            return 400, b""
        matches = [
            (k, a)
            for k, a in self.config["accounts"].items()
            if a.get("token")
            and hmac.compare_digest(
                authorization.encode(), ("Bearer " + a["token"]).encode()
            )
        ]
        if len(matches) != 1:
            return 403, b""
        account, a = matches[0]
        try:
            m = json.loads(payload.decode(), parse_float=lambda _: None)
            if canonical(m) != payload or not validator.is_valid(m) or "sig" not in m:
                return 400, b""
            body = verify(
                m, Ed25519PublicKey.from_public_bytes(bytes.fromhex(a["public"]))
            )
        except InvalidSignature:
            return 403, b""
        except (ValueError, TypeError, RecursionError, KeyError):
            return 400, b""
        try:
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                status, response = self._handle(account, body, int(time.time()))
                result = canonical(response) if response else b""
                if len(result) > 65536:
                    raise ValueError("response too large")
                return status, result
        except Exception:  # noqa: BLE001 - contain application errors at the HTTP boundary
            return 503, b""

    def __init__(self, config, db, skills: dict[str, SignedSkill]):
        self.skills = skills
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

    def _handle(self, account, b, now):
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
            skill = self.skills.get(b["skill"])
            if (
                not skill
                or b["skill"] not in policy["skills"]
                or skill.effect != b["effect"]
            ):
                return 200, reply("decline", quote=b["id"])
            terms = {
                "price": skill.price,
                "eta": skill.eta,
                "retention": skill.retention,
            }
            if any(v > b["max" + k.title()] for k, v in terms.items()):
                return 200, reply("decline", quote=b["id"])
            offer = reply(
                "offer",
                id=uid(),
                quote=b["id"],
                skill=b["skill"],
                effect=b["effect"],
                **terms,
                keys=list(skill.keys),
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
        skill = self.skills.get(o["skill"])
        if (
            o["skill"] not in self.config["accounts"][account]["skills"]
            or b["terms"] != digest(o)
            or b["expires"] > o["expires"]
            or b["approved"] != write
            or skill is None
            or skill.effect != o["effect"]
            or (o["price"], o["eta"], o["retention"], o["keys"])
            != (skill.price, skill.eta, skill.retention, list(skill.keys))
            or set(b["context"]) != set(o["keys"])
            or skill.validate(account, json.loads(canonical(b))) is not True
        ):
            return 403, None
        if db.execute("SELECT 1 FROM results WHERE offer=?", (o["id"],)).fetchone():
            return 409, None
        # Only effects committed by this same SQLite transaction are safe here.
        output = skill.execute(db, account, json.loads(canonical(b)))
        now = int(time.time())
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
                canonical(receipt) if o["retention"] else None,
                now + o["retention"],
            ),
        )
        return 200, receipt


def publish_directory(private_key, sequence, entries, revoked=(), *, lifetime=3600):
    """Publish only operator-verified bindings. The issuer key stays offline."""
    if not (0 < lifetime <= 86400 and sequence > 0):
        raise ValueError("Invalid directory lifetime or sequence")
    now = int(time.time())
    body = {
        "sequence": sequence,
        "issued": now,
        "expires": now + lifetime,
        "entries": entries,
        "revoked": list(revoked),
    }
    signature = private_key.sign(b"ACP-DIRECTORY-1\n" + canonical(body))
    message = canonical(
        {"body": body, "sig": base64.urlsafe_b64encode(signature).decode().rstrip("=")}
    )
    if len(message) > 65536:
        raise ValueError("Directory exceeds the response limit")
    return message


def _portable(value, depth=0):
    if depth > 64:
        raise ValueError("Too deep")
    if isinstance(value, dict):
        for k, v in value.items():
            if not isinstance(k, str):
                raise TypeError("Non-string key")
            _portable(v, depth + 1)
        return value
    if isinstance(value, list):
        for v in value:
            _portable(v, depth + 1)
    elif (
        value is not None
        and not isinstance(value, (str, bool))
        and not (isinstance(value, int) and abs(value) <= 9007199254740991)
    ):
        raise ValueError("Use safe integers or strings")
    return value


def pack_data(data, attachments=()):
    import re

    refs = list(attachments)
    if not isinstance(data, dict) or len(refs) > 16:
        raise ValueError("Invalid data")
    for ref in refs:
        if set(ref) != {
            "issuer",
            "audience",
            "subject",
            "expires",
            "id",
            "mediaType",
            "size",
            "sha256",
        } or any(
            not re.fullmatch("[A-Za-z][A-Za-z0-9_.-]{0,63}", ref[k])
            for k in ("issuer", "audience", "subject")
        ):
            raise ValueError("Invalid scope")
        if (
            not all(
                type(ref[k]) is int and 0 < ref[k] <= 2147483647
                for k in ("size", "expires")
            )
            or not re.fullmatch("[0-9a-f]{64}", ref["sha256"])
            or not re.fullmatch("[a-z0-9.+-]+/[a-z0-9.+-]+", ref["mediaType"])
            or not re.fullmatch(
                "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}",
                ref["id"],
            )
        ):
            raise ValueError("Invalid reference")
    if len({r["id"] for r in refs}) != len(refs):
        raise ValueError("Duplicate reference")
    body = {"attachments": refs, "data": data}
    _portable(body)

    def order(v):
        if isinstance(v, dict):
            return {
                k: order(v[k]) for k in sorted(v, key=lambda s: s.encode("utf-16-be"))
            }
        if isinstance(v, list):
            return [order(x) for x in v]
        return v

    text = json.dumps(order(body), ensure_ascii=False, separators=(",", ":"))
    text.encode()
    if len(text) > 4096:
        raise ValueError("Use a resource reference")
    return {"acpData": text}


def unpack_data(fields):
    obj = json.loads(fields["acpData"])
    if pack_data(obj["data"], obj["attachments"]) != fields:
        raise ValueError("Noncanonical document")
    return obj


def read_attachment(ref, scope, max_bytes, types, read):
    pack_data({}, [ref])
    if (
        any(ref[k] != scope[k] for k in ("issuer", "audience", "subject"))
        or not time.time() < ref["expires"] <= scope["expires"]
        or ref["size"] > max_bytes
        or ref["mediaType"] not in types
    ):
        raise ValueError("Denied")
    buf = bytearray()
    for chunk in read(ref["id"]):
        if len(buf) + len(chunk) > ref["size"] or time.time() >= ref["expires"]:
            raise ValueError("Expired or oversized")
        buf.extend(chunk)
    if (
        len(buf) != ref["size"]
        or hashlib.sha256(buf).hexdigest() != ref["sha256"]
        or time.time() >= ref["expires"]
    ):
        raise ValueError("Invalid resource")
    return bytes(buf)

def prove_origin(request, origin, issuer, private_key):
    """Call only with configured origin and identity. Never sign an arbitrary payload."""
    proof=json.loads(request)
    if (canonical(proof)!=request or set(proof)!={"issuer","origin","nonce"} or
        proof["issuer"]!=issuer or proof["origin"]!=origin or
        str(uuid.UUID(proof["nonce"],version=4))!=proof["nonce"]):
        raise ValueError("Invalid key challenge")
    proof["key"]=base64.urlsafe_b64encode(private_key.public_key().public_bytes_raw()).decode().rstrip("=")
    sig=private_key.sign(b"ACP-ORIGIN-1\n"+canonical(proof))
    return canonical({"body":proof,"sig":base64.urlsafe_b64encode(sig).decode().rstrip("=")})


def verify_execution(
    offer, grant, receipt, *, home, issuer, home_key, issuer_key, skill, grant_id
):
    """Audit an authorized transcript with external public keys. Never triggers execution."""
    offer, grant, receipt = json.loads(canonical([offer, grant, receipt]))
    if home == issuer or home_key.public_bytes_raw() == issuer_key.public_bytes_raw():
        raise ValueError("Separate identities required")
    for message in (offer, grant, receipt):
        if len(canonical(message)) > 65536:
            raise ValueError("Oversized proof")
    o = verify(offer, issuer_key)
    g = verify(grant, home_key)
    r = verify(receipt, issuer_key)
    if not (
        (o["op"], g["op"], r["op"]) == ("offer", "grant", "receipt")
        and o["from"] == r["from"] == g["to"] == issuer
        and o["to"] == r["to"] == g["from"] == home
        and o["skill"] == skill
        and g["offer"] == o["id"]
        and g["terms"] == digest(o)
        and g["expires"] <= o["expires"]
        and g["approved"] == (o["effect"] == "write")
        and set(g["context"]) == set(o["keys"])
        and r["grant"] == g["id"] == grant_id
        and r["request"] == digest(g)
        and r["revision"] == g["revision"]
        and r["step"] == g["step"]
        and r["price"] == o["price"]
        and r["completed"] <= int(time.time())
    ):
        raise ValueError("Unbound transcript")
    return r["output"]
