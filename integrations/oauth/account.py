"""A public native OAuth client for one preconfigured ACP answer provider."""

from __future__ import annotations

import json
import queue
import re
import secrets
import sys
import threading
import time
import webbrowser
from contextlib import contextmanager
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import httpx2
from authlib.integrations.httpx_client import OAuth2Client

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import Peer, Router
from acp_continuity.answer import ANSWER, ask
from acp_continuity.transport import verify_origin
from acp_continuity.wire import TOKEN, decode

SCOPE = "acp.answer.read"
CALLBACK = "/oauth/callback"


class LinkError(RuntimeError):
    """Safe, fixed messages only. Do not forward HTTP or OAuth exception objects."""


def require(ok):
    if not ok:
        raise LinkError("Account linking failed.")


@dataclass(frozen=True)
class Settings:
    """Trusted operator configuration. No URLs come from cards or user questions."""

    issuer: str
    provider: str
    client_id: str
    authorize_path: str = "/authorize"
    token_path: str = "/token"
    revoke_path: str = "/revoke"

    def validate(self, *, local=False):
        for value in (self.issuer, self.provider):
            verify_origin(value, allow_loopback=local)
            if local:
                require(value.startswith("http://127.0.0.1:"))
        require(re.fullmatch(r"[A-Za-z0-9._~-]{1,128}", self.client_id))
        paths = (self.authorize_path, self.token_path, self.revoke_path)
        require(len(set(paths)) == 3)
        for path in paths:
            require(re.fullmatch(r"(?:/[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*)+", path))

    @property
    def resource(self):
        return self.provider + "/acp"


def fields(raw):
    """Parse one bounded form or query, rejecting duplicate and blank parameters."""
    pairs = parse_qsl(
        raw,
        keep_blank_values=True,
        strict_parsing=True,
        errors="strict",
        max_num_fields=20,
    )
    require(len(dict(pairs)) == len(pairs) and all(k and v for k, v in pairs))
    return dict(pairs)


class LocalHandler(BaseHTTPRequestHandler):
    """Small loopback handler shared by the callback and the optional test issuer."""

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *args):
        pass  # The URL may contain a state value or an authorization code.

    def checked_path(self):
        require(
            self.headers.get_all("Host") == [f"127.0.0.1:{self.server.server_port}"]
        )
        require(
            len(self.path) <= 8192
            and self.path.startswith("/")
            and "#" not in self.path
        )
        parsed = urlsplit(self.path)
        require(not parsed.netloc and not parsed.scheme)
        return parsed

    def respond(self, status, text, mime="text/plain", location=None):
        data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Pragma", "no-cache")
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header(
            "Referrer-Policy", "same-origin" if mime == "text/html" else "no-referrer"
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
            "form-action 'self' http://127.0.0.1:*; style-src 'unsafe-inline'",
        )
        self.send_header("Content-Length", str(len(data)))
        if location:
            self.send_header("Location", location)
        self.end_headers()
        self.wfile.write(data)


@contextmanager
def listener(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = threading.Thread(
            target=server.serve_forever, args=(0.05,), daemon=True
        )
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join()


def authorization_code(params, issuer, state):
    require(params.get("iss") == issuer)
    require(secrets.compare_digest(params.get("state", "").encode(), state.encode()))
    if "error" in params:
        require("code" not in params)
        return None
    code = params.get("code")
    require(isinstance(code, str) and 1 <= len(code) <= 4096)
    require(not {"access_token", "refresh_token", "id_token"}.intersection(params))
    return code


class _BoundedTransport(httpx2.HTTPTransport):
    """Read at most 64 KiB of uncompressed OAuth endpoint responses."""

    def handle_request(self, request):
        response = super().handle_request(request)
        try:
            require(response.status_code == 200)
            require(
                response.headers.get("content-encoding", "identity").lower()
                == "identity"
            )
            body = bytearray()
            for chunk in response.iter_raw():
                require(len(body) + len(chunk) <= 65536)
                body.extend(chunk)
            return httpx2.Response(
                response.status_code, headers=response.headers, content=bytes(body)
            )
        finally:
            response.close()


def _client(config, redirect=None):
    def inspect(response):
        # Runs before Authlib parses the response or fills omitted refresh fields.
        require(response.status_code == 200)
        if response.request.url.path == config.token_path:
            require(
                response.headers.get("content-type", "").split(";")[0].lower()
                == "application/json"
            )
            data = decode(response.read())
            require(data.get("scope") == SCOPE)
            require(data.get("token_type", "").lower() == "bearer")
            require(
                type(data.get("expires_in")) is int and 0 < data["expires_in"] <= 86400
            )
            require(data.get("resource", config.resource) == config.resource)
            require(data.get("iss", config.issuer) == config.issuer)
            require(data.get("aud", config.resource) == config.resource)
            require(not {"error", "id_token", "expires_at"}.intersection(data))

    return OAuth2Client(
        client_id=config.client_id,
        token_endpoint_auth_method="none",
        revocation_endpoint_auth_method="none",
        code_challenge_method="S256",
        scope=SCOPE,
        redirect_uri=redirect,
        trust_env=False,
        follow_redirects=False,
        event_hooks={"response": [inspect]},
        timeout=10.0,
        headers={"Accept-Encoding": "identity"},
        transport=_BoundedTransport(trust_env=False),
    )


class LinkedAccount:
    """In-memory, single-user link. No public bearer-token accessor."""

    def __init__(self, config, token, started, local):
        self._config = config
        self._local = local
        self._lock = threading.Lock()
        self._closed = False
        self._access = self._refresh = None
        self._install(token, started)

    def _install(self, data, started):
        access, refresh = data["access_token"], data.get("refresh_token")
        require(
            isinstance(access, str) and len(access) <= 4096 and TOKEN.fullmatch(access)
        )
        require(access != self._access)
        if self._refresh is not None:
            require(refresh and refresh != self._refresh)
        if refresh is not None:
            require(
                isinstance(refresh, str)
                and 1 <= len(refresh) <= 4096
                and refresh != access
            )
        require(data.get("scope") == SCOPE)
        expires = started + data["expires_in"]
        require(expires > time.monotonic())
        self._router = Router(
            [Peer(self._config.provider, access, skills=(ANSWER,), context_keys=())],
            allow_loopback=self._local,
        )
        self._access, self._refresh, self._expires = access, refresh, expires

    def _rotate(self):
        require(not self._closed and self._refresh)
        c = self._config
        try:
            with _client(c) as client:
                started = time.monotonic()
                tokens = client.refresh_token(
                    c.issuer + c.token_path,
                    refresh_token=self._refresh,
                    resource=c.resource,
                )
                self._install(tokens, started)
        except Exception:  # noqa: BLE001 - redact errors across the credential boundary
            # A lost rotation response is ambiguous. Never send the old refresh token again.
            self._closed = True
            raise LinkError("Refresh failed. Disconnect and link again.") from None

    def refresh(self):
        with self._lock:
            self._rotate()

    def ask(self, question):
        with self._lock:
            require(not self._closed)
            if time.monotonic() + 5 >= self._expires:
                self._rotate()
            # No retry or credential renewal after disclosure may have occurred.
            require(isinstance(question, str) and question.strip())
            credentials = (self._access, self._refresh)
            require(not any(t and t in question for t in credentials))
            answer = ask(self._router, question).output
            encoded = json.dumps(answer, ensure_ascii=False)
            require(not any(t and t in encoded for t in credentials))
            return answer

    def disconnect(self):
        """Erase local references even if remote revocation cannot be confirmed."""
        with self._lock:
            self._closed = True
            c = self._config
            failed = False
            for hint, value in (
                ("refresh_token", self._refresh),
                ("access_token", self._access),
            ):
                if not value:
                    continue
                try:
                    with _client(c) as client:
                        client.revoke_token(
                            c.issuer + c.revoke_path, token=value, token_type_hint=hint
                        )
                except Exception:  # noqa: BLE001 - redact errors across the credential boundary
                    failed = True
            self._router = self._access = self._refresh = None
            if failed:
                raise LinkError(
                    "Revocation unconfirmed. Check the issuer's account settings."
                )


def link(config: Settings, *, open_browser=webbrowser.open, local=False, timeout=120):
    """Open the system browser. The callback is bound before the browser opens."""
    config.validate(local=local)
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
    result = queue.Queue(maxsize=1)
    accepted = threading.Event()
    lock = threading.Lock()
    deadline = time.monotonic() + timeout

    class Callback(LocalHandler):
        def do_GET(self):
            try:
                path = self.checked_path()
                require(path.path == CALLBACK)
                code = authorization_code(fields(path.query), config.issuer, state)
                with lock:
                    require(not accepted.is_set() and time.monotonic() < deadline)
                    accepted.set()
                    result.put_nowait(code)
            except (ValueError, LinkError):
                return self.respond(400, "Invalid or expired authorization response.")
            self.respond(200, "Selection received. Return to the application.")

    try:
        with listener(Callback) as origin:
            redirect = origin + CALLBACK
            with _client(config, redirect) as client:
                url, _ = client.create_authorization_url(
                    config.issuer + config.authorize_path,
                    state=state,
                    code_verifier=verifier,
                    resource=config.resource,
                )
            require(open_browser(url))
            code = result.get(timeout=max(0, deadline - time.monotonic()))
        # The one-use callback listener closes before code redemption.
        if not code:
            raise LinkError("Access declined.")
        with _client(config, redirect) as client:
            started = time.monotonic()
            token = client.fetch_token(
                config.issuer + config.token_path,
                code=code,
                grant_type="authorization_code",
                code_verifier=verifier,
                resource=config.resource,
            )
            return LinkedAccount(config, token, started, local)
    except LinkError:
        raise
    except Exception:  # noqa: BLE001 - redact errors across the credential boundary
        raise LinkError("Authorization failed or timed out.") from None
