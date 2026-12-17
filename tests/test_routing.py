"""Loopback checks for negotiation cutoffs, a single acceptance and media types."""

import http.client
import secrets
import threading
import time
import unittest
from contextlib import suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from acp_continuity import (
    DeadlineExceeded,
    NoMatch,
    OutcomeUnknown,
    Peer,
    Policy,
    ProtocolError,
    Provider,
    Router,
    Skill,
    transport,
)
from acp_continuity import wire as w

SKILL = "org.example.lookup.v1"


class Routing(unittest.TestCase):
    def setUp(self):
        self.release = threading.Event()

    def peer(self, *, hold=None, types=None, delays=None, **terms):
        """Hold an actual HTTP response after dispatch until the test finishes."""
        token = secrets.token_urlsafe(24)
        skill = Skill(SKILL, "lookup", lambda data, _: data, **terms)
        agent = Provider("test", [skill], {token: "alice"})
        release, seen = self.release, []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                op = w.unpack(w.decode(raw))[1]["op"] if raw else "card"
                seen.append(op)
                code, mime, body = transport.respond(
                    agent,
                    origin,
                    self.command,
                    self.path,
                    list(self.headers.items()),
                    raw,
                )
                if op == hold:
                    release.wait(2)
                if delays and op in delays:
                    time.sleep(delays[op])
                with suppress(OSError):
                    self.send_response(code)
                    for value in (types or {}).get(op, [mime]):
                        self.send_header("Content-Type", value)
                    self.end_headers()
                    self.wfile.write(body)

            do_POST = do_GET

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        origin = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(
            target=server.serve_forever, args=(0.01,), daemon=True
        )
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.addCleanup(release.set)
        return Peer(origin, token), seen

    def test_rank_within_window_in_configured_order(self):
        late, seen = self.peer(hold="propose", eta_ms=1)
        fast, _ = self.peer(eta_ms=10)
        other, _ = self.peer(eta_ms=20)
        home = Router([late, other, fast], allow_loopback=True)
        start = time.monotonic()
        result = home.delegate(SKILL, {}, quote_timeout=0.2, total_timeout=1)
        self.assertLess(time.monotonic() - start, 1)
        self.assertEqual(result.provider, fast.origin)
        self.assertEqual(
            [d.reason for d in result.decisions],
            ["quote-timeout", "eligible", "selected"],
        )
        self.assertEqual(seen, ["card", "propose"])

    def test_first_acceptable_respects_policy(self):
        denied, denied_ops = self.peer(required_context=("secret",))
        late, late_ops = self.peer(hold="card")
        valid, _ = self.peer()
        home = Router([denied, late, valid], allow_loopback=True)
        result = home.delegate(SKILL, {}, first_acceptable=True, total_timeout=1)
        self.assertEqual(result.provider, valid.origin)
        self.assertEqual(result.decisions[1].reason, "not-awaited")
        self.release.set()
        self.assertNotIn("accept", denied_ops)
        self.assertNotIn("propose", late_ops)

    def test_no_offer_before_cutoff_and_total_deadline(self):
        slow, seen = self.peer(hold="card")
        home = Router([slow], allow_loopback=True)
        with self.assertRaises(NoMatch) as failure:
            home.delegate(SKILL, {}, quote_timeout=0.1)
        self.assertEqual(failure.exception.decisions[0].reason, "quote-timeout")
        with self.assertRaises(DeadlineExceeded):
            home.delegate(SKILL, {}, quote_timeout=1, total_timeout=0.1)
        self.assertNotIn("propose", seen)

    def test_expired_approval_never_sends_input(self):
        valid, seen = self.peer()
        home = Router([valid], allow_loopback=True)
        finished = threading.Event()

        def approve(_):
            self.release.wait(2)
            finished.set()
            return True

        start = time.monotonic()
        with self.assertRaises(DeadlineExceeded):
            home.delegate(SKILL, {"private": 1}, approve=approve, total_timeout=0.2)
        self.assertLess(time.monotonic() - start, 1)
        self.release.set()
        self.assertTrue(finished.wait(1))
        self.assertEqual(seen, ["card", "propose"])

    def test_unconfirmed_accept_never_tries_another_peer(self):
        selected, seen = self.peer(hold="accept")
        other, other_seen = self.peer()
        home = Router([selected, other], allow_loopback=True)
        with self.assertRaises(OutcomeUnknown) as failure:
            home.delegate(SKILL, {}, total_timeout=0.25)
        self.assertEqual(seen.count("accept"), 1)
        self.assertNotIn("accept", other_seen)
        self.assertEqual(failure.exception.provider, selected.origin)
        w.verify_uuid(failure.exception.offer_id)
        w.verify_uuid(failure.exception.message_id)

    def test_total_budget_is_not_reset_between_requests(self):
        peer, seen = self.peer(delays={"propose": 0.2, "accept": 0.25})
        with self.assertRaises(OutcomeUnknown):
            Router([peer], allow_loopback=True).delegate(SKILL, {}, total_timeout=0.35)
        self.assertEqual(seen, ["card", "propose", "accept"])

    def test_invalid_options_fail_before_discovery(self):
        valid, seen = self.peer()
        home = Router([valid], allow_loopback=True)
        for options in (
            {"quote_timeout": 0},
            {"quote_timeout": True},
            {"total_timeout": float("nan")},
            {"total_timeout": -1},
            {"total_timeout": 121},
            {"first_acceptable": "true"},
        ):
            with self.assertRaises(ProtocolError):
                home.delegate(SKILL, {}, **options)
        self.assertFalse(seen)

    def test_request_content_type(self):
        peer, _ = self.peer()
        body = w.encode(w.envelope(Policy().propose(SKILL)))
        for types, status in (
            ([w.MIME.upper() + '; Charset="UTF-8"'], 200),
            ([w.MIME + "; charset=utf-8"], 200),
            ([w.MIME + "; charset=iso-8859-1"], 415),
            ([w.MIME + "; charset=UTF-8; charset=UTF-8"], 415),
            ([w.MIME + "; profile=anything"], 415),
            ([w.MIME, w.MIME], 400),
        ):
            with self.subTest(types=types):
                conn = http.client.HTTPConnection(
                    urlsplit(peer.origin).netloc, timeout=2
                )
                conn.putrequest("POST", w.SEND)
                for value in types:
                    conn.putheader("Content-Type", value)
                conn.putheader("Authorization", "Bearer " + peer.token)
                conn.putheader("A2A-Version", "1.0")
                conn.putheader("A2A-Extensions", w.EXT)
                conn.putheader("Content-Length", len(body))
                conn.endheaders(body)
                with conn.getresponse() as response:
                    self.assertEqual(response.status, status)
                conn.close()

    def test_response_content_type(self):
        for op, mime in (
            ("card", "application/json"),
            ("propose", w.MIME),
            ("accept", w.MIME),
        ):
            for types in (
                [mime + "; charset=iso-8859-1"],
                [mime + "; charset=utf-8; charset=utf-8"],
                [mime, mime],
            ):
                peer, seen = self.peer(types={op: types})
                with (
                    self.subTest(op=op, types=types),
                    self.assertRaises(OutcomeUnknown if op == "accept" else NoMatch),
                ):
                    Router([peer], allow_loopback=True).delegate(SKILL, {})
                self.assertEqual(seen[-1], op)
        valid, _ = self.peer(
            types={
                "card": ['Application/JSON; charset="UTF-8"'],
                "propose": [w.MIME + ";charset=utf-8"],
                "accept": [w.MIME.upper() + '; CHARSET="utf-8"'],
            }
        )
        result = Router([valid], allow_loopback=True).delegate(SKILL, {"ok": True})
        self.assertEqual(result.output, {"ok": True})
