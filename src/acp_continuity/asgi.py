"""Dependency-free ASGI 3 HTTP adapter for a single Provider process."""

from __future__ import annotations

import asyncio

from .provider import Provider
from .transport import error, respond, verify_origin
from .wire import LIMIT


def asgi_app(provider: Provider, origin: str, *, allow_loopback: bool = False):
    """Use a trusted public origin behind TLS. Never infer it from Host headers."""
    verify_origin(origin, allow_loopback)

    async def app(scope, receive, send):
        if scope["type"] == "lifespan":
            while True:
                event = await receive()
                if event["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif event["type"] == "lifespan.shutdown":
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        if scope["type"] != "http":
            raise ValueError("HTTP only")
        headers = [
            (k.decode("latin1"), v.decode("latin1")) for k, v in scope["headers"]
        ]
        body = bytearray()
        while True:
            event = await receive()
            if event["type"] == "http.disconnect":
                return
            chunk = event.get("body", b"")
            if len(body) + len(chunk) > LIMIT:
                response = error(413, "TOO_LARGE")
                break
            body.extend(chunk)
            if not event.get("more_body"):
                path = scope["path"] if not scope.get("query_string") else ""
                response = await asyncio.to_thread(
                    respond,
                    provider,
                    origin,
                    scope["method"],
                    path,
                    headers,
                    bytes(body),
                )
                break
        status, mime, payload = response
        outgoing = [(b"content-type", mime.encode()), (b"cache-control", b"no-store")]
        if status == 401:
            outgoing.append((b"www-authenticate", b"Bearer"))
        await send(
            {"type": "http.response.start", "status": status, "headers": outgoing}
        )
        await send({"type": "http.response.body", "body": payload})

    return app
