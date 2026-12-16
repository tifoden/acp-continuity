"""Real HTTP consent, callback, token exchange and authenticated ACP delegation."""

import contextlib
import io
import json
import re
import secrets
import sys
import time
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

import httpx2

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import NoMatch
from acp_continuity.answer import ask
from authlib.oauth2.rfc7636 import create_s256_code_challenge

from account import (
    CALLBACK,
    SCOPE,
    LinkError,
    Settings,
    authorization_code,
    fields,
    link,
)
from fixture import ALIAS, CLIENT, demo_services, validate_claims


def simulated_user(url, choice="allow"):
    """Follow the actual consent form and redirect, without opening a system browser."""
    with httpx2.Client(trust_env=False, follow_redirects=False) as browser:
        page = browser.get(url)
        page.raise_for_status()
        assert 'action="/decision"' in page.text and "Allow read access" in page.text
        ticket = re.search(r'name="ticket" value="([A-Za-z0-9_-]+)"', page.text)[1]
        origin = url.split("/authorize")[0]
        post = {"ticket": ticket, "choice": choice}
        decision = browser.post(
            origin + "/decision", data=post, headers={"Origin": origin}
        )
        assert decision.status_code == 303
        returned = browser.get(decision.headers["location"])
        assert returned.status_code == 200
        return True


class OAuth(unittest.TestCase):
    def setUp(self):
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.issuer, self.library = self.stack.enter_context(demo_services())
        self.config = self.issuer.config

    def session(self):
        return link(self.config, local=True, open_browser=simulated_user, timeout=5)

    def test_consent_rotation_answer_and_revoke(self):
        output = io.StringIO()
        with contextlib.redirect_stderr(output), contextlib.redirect_stdout(output):
            account = self.session()
            old = account._access
            account.refresh()
            self.assertFalse(self.issuer.inspect(old)["active"])
            self.assertNotEqual(old, account._access)
            current = account._access
            router = account._router
            answer = account.ask("Loans?")
            self.assertEqual(
                answer,
                {
                    "text": "Your sample library account has two books on loan.",
                    "sources": [],
                },
            )
            self.assertEqual(self.library.calls, [(ALIAS, "Loans?")])
            self.assertNotIn(current, repr(account))
            account.disconnect()
            self.assertFalse(self.issuer.inspect(current)["active"])
            with self.assertRaises(NoMatch):
                ask(router, "After revocation")
            self.assertEqual(len(self.library.calls), 1)
            with self.assertRaises(LinkError):
                account.ask("After disconnect")
        self.assertNotIn(old, output.getvalue())
        self.assertNotIn(current, output.getvalue())

    def test_declined_consent(self):
        with self.assertRaisesRegex(LinkError, "declined"):
            link(
                self.config,
                local=True,
                open_browser=lambda u: simulated_user(u, "deny"),
                timeout=5,
            )
        self.assertFalse(self.issuer.codes or self.issuer.grants or self.library.calls)

    def test_callback_integrity(self):
        valid = {"iss": self.config.issuer, "state": "correct", "code": "accepted"}
        for change in (
            {"iss": "https://other.example.org"},
            {"state": "wrong"},
            {"error": "access_denied"},
            {"access_token": "unexpected"},
            {"iss": None},
        ):
            with self.assertRaises(LinkError):
                authorization_code(dict(valid, **change), self.config.issuer, "correct")
        with self.assertRaises(LinkError):
            fields("state=x&state=y")

    def test_approval_ticket_and_pkce(self):
        authorize, exchange = self.requests()
        ticket = self.issuer.begin(authorize)
        callback = self.issuer.decide(ticket, "allow")
        with self.assertRaises(KeyError):
            self.issuer.decide(ticket, "allow")
        code = fields(urlsplit(callback).query)["code"]
        exchange.update(code=code)
        with self.assertRaises(LinkError):
            self.issuer.exchange(
                dict(exchange, code_verifier=secrets.token_urlsafe(64))
            )
        with self.assertRaises(KeyError):
            self.issuer.exchange(exchange)
        self.assertFalse(self.issuer.grants)

    def requests(self):
        verifier = secrets.token_urlsafe(64)
        shared = {
            "client_id": CLIENT,
            "redirect_uri": "http://127.0.0.1:60123" + CALLBACK,
            "resource": self.config.resource,
        }
        authorize = dict(
            shared,
            response_type="code",
            code_challenge_method="S256",
            scope=SCOPE,
            code_challenge=create_s256_code_challenge(verifier),
            state=secrets.token_urlsafe(32),
        )
        return authorize, dict(
            shared, grant_type="authorization_code", code_verifier=verifier
        )

    def test_grant_binding(self):
        authorize, exchange = self.requests()
        for change in (
            {"resource": "https://other.example.org/acp"},
            {"client_id": "wrong"},
            {"scope": "acp.write"},
            {"code_challenge_method": "plain"},
            {"redirect_uri": "https://example.org/callback"},
        ):
            with self.assertRaises(LinkError):
                self.issuer.begin(dict(authorize, **change))
        for change in (
            {"resource": "https://other.example.org/acp"},
            {"client_id": "wrong"},
            {"scope": "acp.write"},
            {"redirect_uri": "http://127.0.0.1:60124" + CALLBACK},
        ):
            callback = self.issuer.decide(self.issuer.begin(authorize), "allow")
            code = fields(urlsplit(callback).query)["code"]
            with self.assertRaises(LinkError):
                self.issuer.exchange(dict(exchange, code=code, **change))
        self.assertFalse(self.issuer.grants)

    def test_expiry_and_replay(self):
        session = self.session()
        previous = session._refresh
        session._expires = time.monotonic() - 1
        session.ask("Refresh before lookup")
        self.assertNotEqual(previous, session._refresh)
        with self.assertRaises(ValueError):
            self.issuer.exchange(
                {
                    "client_id": CLIENT,
                    "resource": self.config.resource,
                    "grant_type": "refresh_token",
                    "refresh_token": previous,
                }
            )
        self.assertFalse(self.issuer.inspect(session._access)["active"])
        with self.assertRaises(NoMatch):
            session.ask("This must not reach the handler")
        self.assertEqual(len(self.library.calls), 1)
        session.disconnect()

    def test_resource_server_claims(self):
        session = self.session()
        valid = self.issuer.inspect(session._access)
        for change in (
            {"active": False},
            {"token_type": "refresh_token"},
            {"client_id": "wrong"},
            {"exp": int(time.time()) - 1},
            {"iss": "https://other.example.org"},
            {"aud": "https://other.example.org/acp"},
            {"sub": "other"},
            {"scope": SCOPE + " admin"},
        ):
            with self.assertRaises(LinkError):
                validate_claims(dict(valid, **change), self.config)
        session.disconnect()

    def test_expired_access_token_rejected_before_execution(self):
        account = self.session()
        with (
            patch("fixture.time.time", return_value=time.time() + 120),
            self.assertRaises(NoMatch),
        ):
            ask(account._router, "expired")
        self.assertFalse(self.library.calls)
        account.disconnect()

    def test_redirect_and_response_scope_rejected(self):
        real_exchange = self.issuer.exchange

        def wrong_scope(params):
            return dict(real_exchange(params), scope="acp.answer.read acp.write")

        with (
            patch.object(self.issuer, "exchange", wrong_scope),
            self.assertRaises(LinkError),
        ):
            self.session()
        with (
            patch(
                "account._BoundedTransport.handle_request",
                return_value=httpx2.Response(
                    307, headers={"Location": "https://example.invalid"}
                ),
            ),
            self.assertRaises(LinkError),
        ):
            self.session()
        self.assertFalse(self.library.calls)

    def test_revocation_failure_always_clears_credentials(self):
        account = self.session()
        with (
            patch.object(self.issuer, "revoke", side_effect=ValueError),
            self.assertRaisesRegex(LinkError, "unconfirmed"),
        ):
            account.disconnect()
        self.assertIsNone(account._access)
        self.assertIsNone(account._refresh)
        with self.assertRaises(LinkError):
            account.ask("after disconnect")
        self.assertFalse(self.library.calls)

    def test_successful_code_is_single_use(self):
        authorize, exchange = self.requests()
        callback = self.issuer.decide(self.issuer.begin(authorize), "allow")
        exchange["code"] = fields(urlsplit(callback).query)["code"]
        self.issuer.exchange(exchange)
        with self.assertRaises(KeyError):
            self.issuer.exchange(exchange)

    def test_no_ambient_endpoint_selection(self):
        sample = Settings(
            **json.loads(Path(__file__).with_name("settings.example.json").read_text())
        )
        sample.validate()
        for change in (
            {"issuer": self.config.issuer},
            {"provider": self.config.provider},
            {"authorize_path": "//elsewhere"},
            {"token_path": "/../token"},
            {"revoke_path": "https://other.example.org/revoke"},
        ):
            with self.assertRaises((LinkError, ValueError)):
                replace(sample, **change).validate()


if __name__ == "__main__":
    unittest.main(verbosity=2)
