"""HTTP+JSON transport. The bundled server is deliberately loopback only."""

from __future__ import annotations

import http.client
import re
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from . import wire as w
from .provider import Provider, Refusal
from .wire import Json


def verify_origin(origin: str, allow_loopback: bool = False) -> None:
    w.check(
        isinstance(origin, str)
        and re.fullmatch(
            r"https?://(?:[a-z0-9]+(?:[.-][a-z0-9-]+)*|\[::1\])(?::[1-9][0-9]{0,4})?",
            origin,
        )
    )
    u = urlsplit(origin)
    w.check(u.port is None or 1 <= u.port <= 65535)
    w.check(u.port != (443 if u.scheme == "https" else 80))
    w.check(
        u.scheme == "https" or (allow_loopback and u.hostname in ("127.0.0.1", "::1"))
    )


def _media_type(value: str, expected: str) -> bool:
    # HTTPResponse.getheader joins repeated fields with a comma, which fails here.
    return (
        re.fullmatch(
            r"[ \t]*"
            + re.escape(expected)
            + r'(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*',
            value,
            re.ASCII | re.IGNORECASE,
        )
        is not None
    )


class RequestWindow:
    """Interrupt outstanding sockets together, including trickling response bodies."""

    def __init__(self, deadline: float | None):
        self.deadline = deadline
        self._lock = threading.Lock()
        self._closed = False
        self._sockets: set[socket.socket] = set()

    def remaining(self) -> float | None:
        if self.deadline is None:
            return None
        return max(0.0, self.deadline - time.monotonic())

    def close(self) -> None:
        with self._lock:
            self._closed = True
            for sock in self._sockets:
                with suppress(OSError):
                    sock.shutdown(socket.SHUT_RDWR)

    def request(
        self, origin: str, timeout: float, body: bytes | None = None, token: str = ""
    ) -> Json:
        with self._lock:
            remaining = self.remaining()
            if self._closed or remaining == 0:
                raise TimeoutError
            if remaining is not None:
                timeout = min(timeout, remaining)
        return request(origin, timeout, body, token, _window=self)

    def track(self, sock: socket.socket) -> None:
        with self._lock:
            # A connect or DNS lookup may finish after the caller stopped waiting.
            if self._closed or self.remaining() == 0:
                raise TimeoutError
            self._sockets.add(sock)

    def release(self, sock: socket.socket) -> None:
        with self._lock:
            self._sockets.discard(sock)


def request(
    origin: str,
    timeout: float,
    body: bytes | None = None,
    token: str = "",
    *,
    _window: RequestWindow | None = None,
) -> Json:
    """No redirects, proxies, cookies, host rewriting or ambient credentials."""
    url = urlsplit(origin)
    conn_type = (
        http.client.HTTPSConnection
        if url.scheme == "https"
        else http.client.HTTPConnection
    )
    conn = conn_type(url.netloc, timeout=timeout)
    sock = None
    try:
        if _window is not None:
            conn.connect()
            sock = conn.sock
            assert sock is not None
            _window.track(sock)
        if body is None:
            conn.request("GET", w.CARD, headers={"Accept": "application/json"})
        else:
            conn.request(
                "POST",
                w.SEND,
                body=body,
                headers={
                    "Authorization": "Bearer " + token,
                    "Content-Type": w.MIME,
                    "Accept": w.MIME,
                    "A2A-Version": "1.0",
                    "A2A-Extensions": w.EXT,
                },
            )
        with conn.getresponse() as res:
            w.check(res.status == 200)
            expected = "application/json" if body is None else w.MIME
            w.check(_media_type(res.getheader("Content-Type", ""), expected))
            w.check(res.getheader("Content-Encoding", "identity") == "identity")
            declared = res.length
            w.check(declared is None or declared <= w.LIMIT)
            raw = res.read(w.LIMIT + 1)
            w.check(declared is None or len(raw) == declared)
            return w.decode(raw)
    finally:
        if _window is not None and sock is not None:
            _window.release(sock)
        conn.close()


def error(status: int, code: str) -> tuple[int, str, bytes]:
    domain = (
        "a2a-protocol.org"
        if code in ("VERSION_NOT_SUPPORTED", "EXTENSION_SUPPORT_REQUIRED")
        else "acp-continuity"
    )
    return (
        status,
        w.MIME,
        w.encode(
            {
                "error": {
                    "code": status,
                    "message": code,
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                            "reason": code,
                            "domain": domain,
                        }
                    ],
                }
            }
        ),
    )


def respond(
    provider: Provider,
    origin: str,
    method: str,
    path: str,
    headers: list[tuple[str, str]],
    body: bytes,
) -> tuple[int, str, bytes]:
    """Pure HTTP binding shared with application servers (headers must preserve duplicates)."""
    try:
        if method == "GET" and path == w.CARD:
            return 200, "application/json", w.encode(provider.card(origin))
        if method != "POST" or path != w.SEND:
            return error(404, "NOT_FOUND")

        def header(name: str) -> str:
            values = [v for k, v in headers if k.lower() == name]
            w.check(len(values) <= 1)
            return values[0] if values else ""

        auth = header("authorization")
        provider.authenticate(auth)
        if header("a2a-version") != "1.0":
            return error(400, "VERSION_NOT_SUPPORTED")
        if header("a2a-extensions") != w.EXT:
            return error(400, "EXTENSION_SUPPORT_REQUIRED")
        if header("content-encoding") or not _media_type(
            header("content-type"), w.MIME
        ):
            return error(415, "UNSUPPORTED_MEDIA_TYPE")
        if len(body) > w.LIMIT:
            return error(413, "TOO_LARGE")
        return 200, w.MIME, w.encode(provider.dispatch(auth, w.decode(body)))
    except Refusal as exc:
        return error(exc.status, exc.reason)
    except (ValueError, TypeError, RecursionError):
        return error(400, "INVALID_REQUEST")
    except Exception:
        return error(500, "INTERNAL_ERROR")


@contextmanager
def serve(provider: Provider, port: int = 0) -> Iterator[str]:
    """Run the reference provider on an ephemeral loopback port, then tear it down."""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def _respond(self, response):
            status, mime, data = response
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            # HTTP/1.0 fixture handles one request per socket. Signal closure before the next POST.
            self.send_header("Connection", "close")
            self.send_header("Cache-Control", "no-store")
            if status == 401:
                self.send_header("WWW-Authenticate", "Bearer")
            self.end_headers()
            self.wfile.write(data)

        def _handle(self):
            body = b""
            if self.command == "POST":
                raw = self.headers.get_all("Content-Length", [])
                if (
                    "Transfer-Encoding" in self.headers
                    or len(raw) != 1
                    or not re.fullmatch("[0-9]{1,9}", raw[0])
                ):
                    return self._respond(error(400, "INVALID_REQUEST"))
                n = int(raw[0])
                if n > w.LIMIT:
                    return self._respond(error(413, "TOO_LARGE"))
                body = self.rfile.read(n)
                if len(body) != n:
                    return self._respond(error(400, "INVALID_REQUEST"))
            self._respond(
                respond(
                    provider,
                    origin,
                    self.command,
                    self.path,
                    list(self.headers.items()),
                    body,
                )
            )

        do_GET = do_POST = _handle

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        origin = f"http://127.0.0.1:{server.server_port}"
        worker = threading.Thread(
            target=server.serve_forever, args=(0.05,), daemon=True
        )
        worker.start()
        try:
            yield origin
        finally:
            server.shutdown()
            worker.join()
