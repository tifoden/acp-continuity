"""Expose a trusted existing read-only HTTP JSON bot as a local ACP answer provider."""

from __future__ import annotations

import argparse
import http.client
import os
import re
import threading
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from . import wire as w
from .answer import ANSWER, answer_skill
from .provider import Provider
from .transport import _media_type, serve, verify_origin

_FIELDS = {
    "name",
    "origin",
    "path",
    "auth",
    "locale",
    "request",
    "textPath",
    "priceMicros",
    "retentionSeconds",
    "etaMs",
    "readOnly",
}
_MARKER = {"$input": "question"}


def _render(value: Any, question: str, seen: list[bool]) -> Any:
    if isinstance(value, dict):
        if value == _MARKER:
            seen.append(True)
            return question
        w.check("$input" not in value)
        return {k: _render(v, question, seen) for k, v in value.items()}
    if isinstance(value, list):
        return [_render(v, question, seen) for v in value]
    return value


def _post(
    origin: str,
    path: str,
    payload: bytes,
    key: str | None,
    *,
    a2a=False,
    poll=False,
    diagnostic=None,
) -> w.Json:
    url = urlsplit(origin)
    cls = (
        http.client.HTTPSConnection
        if url.scheme == "https"
        else http.client.HTTPConnection
    )
    conn = cls(url.netloc, timeout=20)
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if a2a:
        headers.update({"Content-Type": w.MIME, "Accept": w.MIME, "A2A-Version": "1.0"})
    if key is not None:
        headers["Authorization"] = "Bearer " + key
    try:
        conn.request(
            "GET" if poll else "POST",
            path,
            body=None if poll else payload,
            headers=headers,
        )
        with conn.getresponse() as res:
            if res.status != 200 and diagnostic:
                diagnostic(
                    f"Upstream HTTP {res.status}. Check the interface URL and upstream authorization. No automatic retry."
                )
            w.check(res.status == 200)
            mime = res.getheader("Content-Type", "")
            if not (
                _media_type(mime, "application/json")
                or (a2a and _media_type(mime, w.MIME))
            ):
                if diagnostic:
                    diagnostic(
                        "Expected application/a2a+json or application/json from the A2A interface."
                    )
                raise w.ProtocolError("Unsupported response media type")
            w.check(res.getheader("Content-Encoding", "identity") == "identity")
            n = res.length
            w.check(n is None or 0 <= n <= w.LIMIT)
            raw = res.read(w.LIMIT + 1)
            w.check(n is None or n == len(raw))
            return w.decode(raw)
    finally:
        conn.close()


def adapt(
    config: w.Json,
    access_token: str,
    *,
    upstream_token: str | None = None,
    allow_loopback: bool = False,
) -> Provider:
    """Bind a single-account, audited POST endpoint. Config is trusted, never remote."""
    c = w.decode(w.encode(config))
    w.check(c.keys() == _FIELDS and c["readOnly"] is True)
    verify_origin(c["origin"], allow_loopback)
    path = c["path"]
    w.check(isinstance(path, str) and re.fullmatch(r"/[A-Za-z0-9._~:/-]*", path))
    w.check("//" not in path and not {".", ".."}.intersection(path.split("/")))
    w.check(type(c["request"]) is dict and c["request"] != _MARKER)
    seen: list[bool] = []
    _render(c["request"], "", seen)
    w.check(len(seen) == 1)
    parts = c["textPath"]
    w.check(type(parts) is list and 1 <= len(parts) <= 16)
    for key in parts:
        w.check(
            (type(key) is int and 0 <= key < 1000)
            or (isinstance(key, str) and len(key) > 0)
        )
    if c["auth"] == "bearer":
        w.check(
            upstream_token is not None
            and upstream_token != access_token
            and len(upstream_token) <= 4096
            and w.TOKEN.fullmatch(upstream_token)
        )
    else:
        w.check(c["auth"] == "none" and upstream_token is None)

    def invoke(question: str, context: w.Json) -> w.Json:
        # One structural substitution. Question strings are never parsed as JSON,
        # interpreted as templates or used to select a route, account or headers.
        w.check(
            access_token not in question
            and (not upstream_token or upstream_token not in question)
        )
        data = _render(c["request"], question, [])
        current: Any = _post(c["origin"], path, w.encode(data), upstream_token)
        for part in parts:
            if type(part) is int:
                w.check(type(current) is list)
            else:
                w.check(type(current) is dict)
            current = current[part]
        w.check(type(current) is str)
        w.check(
            access_token not in current
            and (not upstream_token or upstream_token not in current)
        )
        return {"text": current, "sources": []}

    skill = answer_skill(
        invoke,
        locales=(c["locale"],),
        price_micros=c["priceMicros"],
        retention_s=c["retentionSeconds"],
        eta_ms=c["etaMs"],
    )
    return Provider(
        c["name"], [skill], {access_token: "local"}, grants={"local": [ANSWER]}
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path, help="trusted local JSON file")
    parser.add_argument(
        "--port", type=int, default=0, help="local port (default ephemeral)"
    )
    parser.add_argument(
        "--allow-loopback",
        action="store_true",
        help="allow literal HTTP loopback upstream",
    )
    opts = parser.parse_args()
    try:
        w.check(0 <= opts.port <= 65535 and opts.port != 80)
        config = w.decode(opts.config.read_bytes())
        provider = adapt(
            config,
            os.environ["ACP_ACCESS_TOKEN"],
            upstream_token=os.environ.get("ACP_UPSTREAM_TOKEN"),
            allow_loopback=opts.allow_loopback,
        )
    except (KeyError, ValueError, TypeError, OSError, RecursionError):
        parser.error("Invalid mapping or credential configuration")
    with serve(provider, port=opts.port) as origin:
        print(origin, flush=True)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
