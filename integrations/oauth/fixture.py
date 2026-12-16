"""Loopback-only educational issuer. Simulates an already signed-in library user."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import Provider, current_principal, serve
from acp_continuity.answer import ANSWER, answer_skill
from acp_continuity.provider import Refusal
from acp_continuity.wire import TOKEN
from authlib.oauth2.rfc7636 import create_s256_code_challenge

from account import CALLBACK, SCOPE, LocalHandler, Settings, fields, listener, require

CLIENT = "library-home"
USER = "sample-reader"
ALIAS = "local-member"


def digest(value):
    return hashlib.sha256(value.encode()).digest()


def validate_claims(claims, config):
    """Apply to authenticated issuer output only, never to an unverified JWT body."""
    require(claims.get("active") is True and claims.get("token_type") == "Bearer")
    require(claims.get("iss") == config.issuer and claims.get("aud") == config.resource)
    require(
        claims.get("client_id") == config.client_id and claims.get("scope") == SCOPE
    )
    require(type(claims.get("exp")) is int and claims["exp"] > time.time())
    require(claims.get("sub") == USER)
    return ALIAS


class Library(Provider):
    """Resource server with one allowlisted subject and precisely one read grant."""

    def __init__(self, authority):
        self.authority = authority
        self.calls = []

        def answer(question, context):
            require(current_principal() == ALIAS and not context)
            self.calls.append((current_principal(), question))
            return {
                "text": "Your sample library account has two books on loan.",
                "sources": [],
            }

        # Provider requires a nonempty grant table. This placeholder cannot authorize
        # any HTTP request because authenticate() below never uses static tokens.
        super().__init__(
            "Library",
            [answer_skill(answer)],
            {secrets.token_urlsafe(32): ALIAS},
            grants={ALIAS: [ANSWER]},
        )

    def authenticate(self, header):
        scheme, _, token = header.partition(" ")
        try:
            require(
                scheme.lower() == "bearer"
                and len(token) <= 4096
                and TOKEN.fullmatch(token)
            )
            return validate_claims(self.authority.inspect(token), self.authority.config)
        except Exception:  # noqa: BLE001 - fail closed without leaking claims
            raise Refusal(401, "UNAUTHENTICATED") from None


class TestAuthority:
    """Single-client fixture. Every grant has a fixed ten-minute lifetime."""

    def __init__(self):
        self.lock = threading.Lock()
        self.pending, self.codes = {}, {}
        self.access, self.refresh, self.grants = {}, {}, {}

    def begin(self, p):
        require(p.get("response_type") == "code" and p.get("client_id") == CLIENT)
        require(p.get("scope") == SCOPE and p.get("resource") == self.config.resource)
        require(p.get("code_challenge_method") == "S256")
        require(re.fullmatch(r"[A-Za-z0-9_-]{43}", p.get("code_challenge", "")))
        require(re.fullmatch(r"[A-Za-z0-9_-]{43}", p.get("state", "")))
        redirect = p["redirect_uri"]
        require(
            re.fullmatch("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}" + CALLBACK, redirect)
        )
        require(1024 < urlsplit(redirect).port <= 65535)
        ticket = secrets.token_urlsafe(32)
        with self.lock:
            self.pending[digest(ticket)] = (time.monotonic() + 120, p.copy())
        return ticket

    def decide(self, ticket, action):
        require(action in ("allow", "deny"))
        with self.lock:
            expires, p = self.pending.pop(digest(ticket))
            require(time.monotonic() < expires)
            params = {"state": p["state"], "iss": self.config.issuer}
            if action == "allow":
                code = secrets.token_urlsafe(32)
                self.codes[digest(code)] = (time.monotonic() + 60, p)
                params["code"] = code
            else:
                params["error"] = "access_denied"
            return p["redirect_uri"] + "?" + urlencode(params)

    def exchange(self, p):
        require(
            p.get("client_id") == CLIENT and p.get("resource") == self.config.resource
        )
        require(p.get("scope", SCOPE) == SCOPE)
        with self.lock:
            now = int(time.time())
            if p["grant_type"] == "authorization_code":
                expires, request = self.codes.pop(digest(p["code"]))
                require(expires > time.monotonic())
                require(p["redirect_uri"] == request["redirect_uri"])
                require(re.fullmatch(r"[A-Za-z0-9._~-]{43,128}", p["code_verifier"]))
                require(
                    secrets.compare_digest(
                        request["code_challenge"],
                        create_s256_code_challenge(p["code_verifier"]),
                    )
                )
                family = secrets.token_hex(16)
                self.grants[family] = {
                    "expires": now + 600,
                    "iss": self.config.issuer,
                    "aud": request["resource"],
                    "client_id": request["client_id"],
                    "scope": request["scope"],
                    "sub": USER,
                }
            elif p["grant_type"] == "refresh_token":
                key = digest(p["refresh_token"])
                family = self.refresh[key]
                grant = self.grants[family]
                if key != grant["current"] or grant["expires"] <= now:
                    # A spent refresh token revokes the whole family, including its successor.
                    del self.grants[family]
                    raise ValueError
                self.access.pop(grant["access"], None)
            else:
                raise ValueError
            access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            grant = self.grants[family]
            grant.update(current=digest(refresh), access=digest(access))
            lifetime = min(60, grant["expires"] - now)
            self.access[grant["access"]] = (family, now + lifetime)
            self.refresh[grant["current"]] = family
            return {
                "access_token": access,
                "refresh_token": refresh,
                "token_type": "Bearer",
                "expires_in": lifetime,
                "scope": SCOPE,
            }

    def inspect(self, token):
        # Trusted in-process lookup. No public introspection endpoint.
        with self.lock:
            family, expires = self.access.get(digest(token), (None, 0))
            if family not in self.grants or expires <= time.time():
                return {"active": False}
            grant = self.grants[family]
            return {
                "active": True,
                "iss": grant["iss"],
                "aud": grant["aud"],
                "client_id": grant["client_id"],
                "scope": grant["scope"],
                "token_type": "Bearer",
                "sub": grant["sub"],
                "exp": expires,
            }

    def revoke(self, p):
        require(p["client_id"] == CLIENT)
        key = digest(p["token"])
        with self.lock:
            family = self.refresh.get(key) or self.access.get(key, (None,))[0]
            self.grants.pop(family, None)


def handler(authority):
    class Issuer(LocalHandler):
        def do_GET(self):
            try:
                path = self.checked_path()
                require(path.path == "/authorize")
                ticket = authority.begin(fields(path.query))
            except (KeyError, TypeError, ValueError, RuntimeError):
                return self.respond(400, "Invalid authorization request.")
            return self.respond(
                200,
                f"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Link your sample library</title>
<style>
body{{background:#f5f7f4;color:#162b26;font:17px/1.6 system-ui;margin:0;padding:6vw}}
main{{max-width:31rem;margin:auto;background:white;border:1px solid #dae4de;border-radius:18px;padding:2rem}}
h1{{font-size:1.75rem;line-height:1.18}}small{{color:#42685b}}button{{font:inherit;font-weight:600;
background:#e8efeb;color:#144339;border:0;border-radius:9px;padding:.6em 1em;cursor:pointer}}
button[value=allow]{{background:#006755;color:white}}code{{overflow-wrap:anywhere}}
</style><main><small>ACP Continuity · Local demo</small><h1>Link your sample library?</h1>
<p>Signed in as <b>Sample Reader</b>. This is a fictional account.</p>
<p>Allow <b>Library Home</b> to ask read-only questions about this account
for up to ten minutes. The app will send one sample question and disconnect.</p>
<p>No write access, private memory or access to other services.</p>
<p><small>Permission</small><br><code>{SCOPE}</code><br><small>Resource</small><br>
<code>{authority.config.resource}</code></p>
<form method="post" action="/decision">
<input type="hidden" name="ticket" value="{ticket}">
<button name="choice" value="deny">Cancel</button>
<button name="choice" value="allow">Allow read access</button></form></main></html>""",
                "text/html",
            )

        def do_POST(self):
            try:
                path = self.checked_path()
                require(not path.query and "Transfer-Encoding" not in self.headers)
                require(
                    self.headers.get_content_type()
                    == "application/x-www-form-urlencoded"
                )
                raw = self.headers.get_all("Content-Length", [])
                require(len(raw) == 1 and 0 < int(raw[0]) <= 16384)
                p = fields(self.rfile.read(int(raw[0])).decode("ascii"))
                if path.path == "/decision":
                    require(self.headers.get_all("Origin") == [authority.config.issuer])
                    location = authority.decide(p["ticket"], p["choice"])
                    return self.respond(303, "", location=location)
                require(
                    "Origin" not in self.headers and "Authorization" not in self.headers
                )
                if path.path == "/token":
                    return self.respond(
                        200, json.dumps(authority.exchange(p)), "application/json"
                    )
                if path.path == "/revoke":
                    authority.revoke(p)
                    return self.respond(200, "")
            except (KeyError, TypeError, ValueError, RuntimeError):
                pass
            self.respond(400, '{"error":"invalid_grant"}', "application/json")

    return Issuer


@contextmanager
def demo_services():
    authority = TestAuthority()
    library = Library(authority)
    with serve(library) as provider, listener(handler(authority)) as issuer:
        authority.config = Settings(issuer, provider, CLIENT)
        yield authority, library
