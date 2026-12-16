"""Small, strict wire codec. Extension payloads are closed, A2A metadata is open."""

from __future__ import annotations

import json
import math
import re
import uuid
from typing import Any

EXT = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
VERSION = "0.1"
MIME = "application/a2a+json"
CARD = "/.well-known/agent-card.json"
SEND = "/acp/message:send"
LIMIT = 1 << 20
MAX_INT = (1 << 53) - 1
TOKEN = re.compile(r"[A-Za-z0-9._~+/-]{16,}={0,2}")
ID = re.compile(r"[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+\.v[1-9][0-9]*")
LOCALE = re.compile(r"[a-z]{2,3}(?:-[A-Z]{2})?")
KEY = re.compile(r"[A-Za-z][A-Za-z0-9_.-]{0,63}")
REASONS = ("skill", "locale", "effect", "price", "retention", "latency", "busy")
Json = dict[str, Any]


class ProtocolError(ValueError):
    """Local policy or wire validation failed."""


def check(ok: object) -> None:
    if not ok:
        raise ProtocolError("Invalid ACP Continuity value")


def valid_id(value: object) -> bool:
    return (
        isinstance(value, str) and len(value) <= 128 and ID.fullmatch(value) is not None
    )


def keys(items: object) -> None:
    if not isinstance(items, (list, tuple)) or len(items) > 32:
        raise ProtocolError("Invalid context key list")
    check(all(isinstance(k, str) and KEY.fullmatch(k) for k in items))
    check(len(items) == len(set(items)))


def uid() -> str:
    return str(uuid.uuid4())


def verify_uuid(value: object) -> None:
    if not isinstance(value, str) or len(value) != 36:
        raise ProtocolError("Invalid UUID")
    try:
        parsed = uuid.UUID(value)
    except ValueError:
        raise ProtocolError("Invalid UUID") from None
    check(parsed.version == 4 and str(parsed) == value)


def _pairs(pairs: list[tuple[str, Any]]) -> Json:
    obj = dict(pairs)
    check(len(pairs) == len(obj))
    return obj


def _json(x: Any, depth: int = 0) -> None:
    check(depth <= 64)
    if type(x) is dict:
        for k, v in x.items():
            check(isinstance(k, str))
            k.encode("utf-8")
            _json(v, depth + 1)
    elif type(x) is list:
        for v in x:
            _json(v, depth + 1)
    elif type(x) is str:
        x.encode("utf-8")
    elif type(x) is int:
        check(abs(x) <= MAX_INT)
    elif type(x) is float:
        check(math.isfinite(x) and (not x.is_integer() or abs(x) <= MAX_INT))
    else:
        check(x is None or type(x) is bool)


def encode(obj: Json) -> bytes:
    check(type(obj) is dict)
    _json(obj)
    raw = json.dumps(
        obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()
    check(len(raw) <= LIMIT)
    return raw


def decode(raw: bytes) -> Json:
    check(len(raw) <= LIMIT)
    obj = json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs)
    check(type(obj) is dict)
    _json(obj)
    return obj


_FIELDS = {
    "propose": "op skill locale effect maxPriceMicros maxRetentionSeconds maxEtaMs",
    "decline": "op inReplyTo reason",
    "offer": "op inReplyTo offerId skill locale effect priceMicros retentionSeconds etaMs requiredContext expiresAt",
    "accept": "op offerId input context",
    "result": "op inReplyTo offerId skill priceMicros output",
}


def _integer(x: object) -> bool:
    # protobuf Value serializes integer terms as doubles, e.g. 0.0.
    return type(x) is int or (type(x) is float and x.is_integer())


def validate(data: Json) -> None:
    check(type(data) is dict)
    op = data.get("op")
    check(type(op) is str and op in _FIELDS and data.keys() == set(_FIELDS[op].split()))
    for k, v in data.items():
        if k in ("inReplyTo", "offerId"):
            verify_uuid(v)
        elif k == "skill":
            check(valid_id(v))
        elif k == "locale":
            check(isinstance(v, str) and LOCALE.fullmatch(v))
        elif k == "effect":
            check(v in ("read", "write"))
        elif k == "reason":
            check(v in REASONS)
        elif k == "requiredContext":
            check(type(v) is list)
            keys(v)
        elif k == "expiresAt":
            check(_integer(v) and 1 <= v <= MAX_INT)
        elif k in ("input", "context", "output"):
            check(type(v) is dict)
            if k == "context":
                keys(list(v))
        elif k != "op":
            check(_integer(v) and 0 <= v <= 2147483647)


def envelope(data: Json) -> Json:
    validate(data)
    role = "ROLE_USER" if data["op"] in ("propose", "accept") else "ROLE_AGENT"
    return {
        "message": {
            "role": role,
            "messageId": uid(),
            "extensions": [EXT],
            "parts": [{"mediaType": "application/json", "data": data}],
        }
    }


def unpack(obj: Json, *, reply_to: str | None = None) -> tuple[str, Json]:
    reply = reply_to is not None
    msg = obj.get("message")
    if type(msg) is not dict or "task" in obj:
        raise ProtocolError("Expected direct message")
    check(msg.get("role") == ("ROLE_AGENT" if reply else "ROLE_USER"))
    check(msg.get("extensions") == [EXT])
    mid = msg.get("messageId")
    if not isinstance(mid, str):
        raise ProtocolError("Expected message ID")
    verify_uuid(mid)
    parts = msg.get("parts")
    if type(parts) is not list or len(parts) != 1:
        raise ProtocolError("Expected one part")
    part = parts[0]
    check(type(part) is dict and part.get("mediaType") == "application/json")
    check(not {"raw", "url", "text"}.intersection(part))
    data = part.get("data")
    if type(data) is not dict:
        raise ProtocolError("Expected JSON object")
    validate(data)
    if reply:
        check(data.get("inReplyTo") == reply_to and mid != reply_to)
    else:
        check(data["op"] in ("propose", "accept"))
    return mid, data
