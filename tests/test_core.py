"""Tests of behavior beyond schema validation. All network traffic stays on loopback."""

import asyncio
import json
import secrets
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from unittest.mock import patch

from acp_continuity import (
    ApprovalRequired,
    NoMatch,
    OutcomeUnknown,
    Peer,
    Policy,
    ProtocolError,
    Provider,
    Router,
    Skill,
    asgi_app,
    current_call,
    current_principal,
    serve,
    transport,
)
from acp_continuity import wire as w
from acp_continuity.provider import Refusal

LOOKUP = "org.example.lookup.v1"
A, B = secrets.token_urlsafe(32), secrets.token_urlsafe(32)


def lookup(data, context):
    return {"value": data["query"], "keys": sorted(context)}


def make(handler=lookup, **kw):
    return Skill(LOOKUP, "echo", handler, **kw)


def provider(skill=None, **opts):
    return Provider("demo", [skill or make()], {A: "alice", B: "bob"}, **opts)


def issue(server):
    return w.unpack(
        server.dispatch("Bearer " + A, request := w.envelope(Policy().propose(LOOKUP))),
        reply_to=request["message"]["messageId"],
    )[1]


def accept(quote, **ctx):
    return w.envelope(
        {
            "op": "accept",
            "offerId": quote["offerId"],
            "input": {"query": "ok"},
            "context": ctx,
        }
    )


class Terms(unittest.TestCase):
    def test_proposals_and_capacity(self):
        service = provider(capacity=1)
        with patch("time.time", return_value=100):
            self.assertEqual(issue(service)["op"], "offer")
            self.assertEqual(issue(service)["reason"], "busy")
        with patch("time.time", return_value=160):
            self.assertEqual(issue(service)["op"], "offer")

    def test_expiry_and_wrong_subject(self):
        service = provider()
        with patch("time.time", return_value=100):
            quote = issue(service)
            with self.assertRaises(Refusal):
                service.dispatch("Bearer " + B, accept(quote))
        with patch("time.time", return_value=160), self.assertRaises(Refusal):
            service.dispatch("Bearer " + A, accept(quote))

    def test_concurrent_single_use(self):
        calls = []

        def handler(data, ctx):
            calls.append(current_call())
            return {"user": current_principal()}

        server = provider(make(handler))
        quote = issue(server)

        def attempt(n):
            try:
                server.dispatch("Bearer " + A, accept(quote))
                return 1
            except Refusal:
                return 0

        with ThreadPoolExecutor(max_workers=16) as pool:
            self.assertEqual(sum(pool.map(attempt, range(64))), 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(
            (calls[0].principal, calls[0].offer_id), ("alice", quote["offerId"])
        )
        with self.assertRaises(LookupError):
            current_principal()

    def test_reject_missing_or_excess_context(self):
        service = provider(make(required_context=("district",)))
        quote = issue(service)
        for ctx in ({}, {"district": "a", "other": "b"}):
            with self.assertRaises(ProtocolError):
                service.dispatch("Bearer " + A, accept(quote, **ctx))
        self.assertIn(
            "message", service.dispatch("Bearer " + A, accept(quote, district="a"))
        )

    def test_denial_matrix(self):
        cases = [
            ("price", {"price_micros": 1}),
            ("latency", {"eta_ms": 30001}),
            ("retention", {"retention_s": 1}),
            ("locale", {"locales": ("en-US",)}),
            ("effect", {"effect": "write"}),
        ]
        for reason, opts in cases:
            service = provider(make(**opts), grants={"alice": [LOOKUP]})
            self.assertEqual(issue(service)["reason"], reason)

    def test_write_grant_closed_by_default(self):
        service = provider(make(effect="write"))
        payload = Policy(effect="write").propose(LOOKUP)
        reply = service.dispatch("Bearer " + A, w.envelope(payload))
        self.assertEqual(reply["message"]["parts"][0]["data"]["op"], "decline")

    def test_numeric_interop_and_parsing(self):
        data = Policy().propose(LOOKUP)
        w.validate(dict(data, maxPriceMicros=0.0))
        for invalid in (False, 1.1, -1, 2**31):
            with self.assertRaises(ProtocolError):
                w.validate(dict(data, maxPriceMicros=invalid))
        for raw in (
            b'{"a":1,"a":2}',
            b'{"k":NaN}',
            b'{"x":9007199254740992}',
            b'{"x":1e999}',
            b'{"k":' + b"[" * 65 + b"]" * 65 + b"}",
            b" " * w.LIMIT + b"{}",
        ):
            with self.assertRaises(ValueError):
                w.decode(raw)

    def test_unexpected_offer_fields(self):
        offer = issue(provider())
        for change in (
            {"extra": "x"},
            {"requiredContext": ["k", "k"]},
            {"expiresAt": True},
            {"locale": "English"},
            {"offerId": "bad"},
            {"skill": "vague"},
        ):
            with self.assertRaises(ProtocolError):
                w.validate(dict(offer, **change))


class Routing(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)

    def peer(self, skill=None, *, grants=None, **permissions):
        token = secrets.token_urlsafe(32)
        agent = Provider("test", [skill or make()], {token: "alice"}, grants=grants)
        return Peer(self.stack.enter_context(serve(agent)), token, **permissions)

    def test_disclosure_and_ranking(self):
        peers = [
            self.peer(make(required_context=("district",), eta_ms=1)),
            self.peer(make(price_micros=2)),
            self.peer(make(price_micros=1, eta_ms=250)),
            self.peer(make(price_micros=1, eta_ms=250)),
        ]
        home = Router(peers, allow_loopback=True)
        self.assertEqual(list(home.discover().values()), [(LOOKUP,)] * 4)
        raw = []
        real = transport.request

        def traced(origin, timeout, body=None, token=""):
            if body:
                raw.append((origin, body))
            else:
                self.assertFalse(token)
            return real(origin, timeout, body, token)

        with patch.object(transport, "request", side_effect=traced):
            res = home.delegate(
                LOOKUP,
                {"query": "sensitive-input"},
                memory={"district": "secret", "unrelated": object()},
                policy=Policy(allowed_context=("district",), max_price_micros=2),
            )
        self.assertEqual(res.provider, peers[2].origin)
        self.assertEqual(res.output["keys"], [])
        self.assertEqual(len(raw), 5)
        self.assertTrue(all(b"secret" not in body for _, body in raw))
        self.assertEqual(
            [o for o, body in raw if b"sensitive-input" in body], [res.provider]
        )
        self.assertEqual(len({w.unpack(w.decode(body))[0] for _, body in raw}), 5)

    def test_no_context_downgrade(self):
        skill = make(required_context=("district",))
        for peer, memory, allowed in (
            (self.peer(skill), {"district": "Riverside"}, ()),
            (self.peer(skill, context_keys=()), {"district": "x"}, ("district",)),
            (self.peer(skill), {}, ("district",)),
        ):
            with self.assertRaises(NoMatch) as failure:
                Router([peer], allow_loopback=True).delegate(
                    LOOKUP, {}, memory=memory, policy=Policy(allowed_context=allowed)
                )
            self.assertEqual(failure.exception.decisions[0].reason, "context-denied")

    def test_discovery_ignores_untrusted_routes(self):
        peer = self.peer()
        home = Router([peer], allow_loopback=True)
        for corrupt in ("origin", "extension", "version", "duplicate"):
            card = provider().card(peer.origin)
            if corrupt == "extension":
                card["capabilities"]["extensions"].append(
                    {"uri": "urn:other", "required": True}
                )
            if corrupt == "version":
                card["capabilities"]["extensions"][0]["params"]["version"] = "0.2"
            if corrupt == "duplicate":
                card["skills"] *= 2
            if corrupt == "origin":
                card["supportedInterfaces"][0]["url"] = "https://elsewhere.example/acp"
            with patch.object(transport, "request", return_value=card) as get:
                with self.assertRaises(NoMatch):
                    home.delegate(LOOKUP, {})
                self.assertEqual(get.call_count, 1)
        with patch.object(transport, "request") as get:
            with self.assertRaises(NoMatch):
                Router([self.peer(skills=())], allow_loopback=True).delegate(LOOKUP, {})
            get.assert_not_called()

    def test_no_failover_or_raw_error_on_ambiguous_execution(self):
        calls = []

        def bad(data, ctx):
            calls.append(1)
            raise ValueError("private")

        def good(data, ctx):
            calls.append(2)
            return {}

        peers = [self.peer(make(bad)), self.peer(make(good))]
        with self.assertRaises(OutcomeUnknown) as failure:
            Router(peers, allow_loopback=True).delegate(LOOKUP, {})
        self.assertEqual(calls, [1])
        self.assertNotIn("private", str(failure.exception))
        self.assertEqual(failure.exception.provider, peers[0].origin)

    def test_write_needs_exact_approval(self):
        calls = []

        def write(data, ctx):
            calls.append((data, ctx))
            return {"ok": True}

        peer = self.peer(
            make(write, effect="write", required_context=("district",)),
            grants={"alice": [LOOKUP]},
        )
        router = Router([peer], allow_loopback=True)
        opts = {
            "policy": Policy(effect="write", allowed_context=("district",)),
            "memory": {"district": "Riverside"},
        }
        for cb in (None, lambda a: False, lambda a: 1):
            with self.assertRaises(ApprovalRequired):
                router.delegate(LOOKUP, {"title": "ok"}, approve=cb, **opts)
        self.assertEqual(calls, [])

        def approve(a):
            self.assertEqual(a.provider, peer.origin)
            a.input["title"] = "changed"
            a.context["district"] = "changed"
            a.offer["priceMicros"] = 10
            return True

        res = router.delegate(LOOKUP, {"title": "ok"}, approve=approve, **opts)
        self.assertEqual(calls, [({"title": "ok"}, {"district": "Riverside"})])
        self.assertEqual(res.offer["priceMicros"], 0)

    def test_revalidate_each_response(self):
        peer = self.peer()
        home = Router([peer], allow_loopback=True)
        real = transport.request
        for step, key, value, expected in (
            ("offer", "inReplyTo", w.uid(), NoMatch),
            ("offer", "priceMicros", 1, NoMatch),
            ("offer", "expiresAt", 1, NoMatch),
            ("offer", "effect", "write", NoMatch),
            ("result", "offerId", w.uid(), OutcomeUnknown),
            ("result", "priceMicros", 1, OutcomeUnknown),
        ):

            def change(*args, step=step, key=key, value=value):
                obj = real(*args)
                if "message" in obj:
                    data = obj["message"]["parts"][0]["data"]
                    if data["op"] == step:
                        data[key] = value
                return obj

            with (
                patch.object(transport, "request", side_effect=change),
                self.assertRaises(expected),
            ):
                home.delegate(LOOKUP, {"query": "ok"})

    def test_credentials_and_pins(self):
        for origin in [
            "http://example.org",
            "https://name@host",
            "https://example.org:443",
            "https://example.org/a",
            "https://example.org?x",
            "https://example.org#x",
            "http://127.0.0.1",
        ]:
            with self.assertRaises(ProtocolError):
                Router([Peer(origin, A)])
        self.assertNotIn(A, repr(Peer("https://provider.example", A)))
        with self.assertRaises(ProtocolError):
            Router([Peer("https://a.example", A), Peer("https://b.example", A)])

    def test_replay_guard_after_approval(self):
        home = Router([self.peer()], allow_loopback=True)
        mid = w.uid()
        with patch.object(
            Skill,
            "quote",
            autospec=True,
            side_effect=lambda s, i, locale, e: {
                "op": "offer",
                "inReplyTo": i,
                "offerId": mid,
                "locale": locale,
                "expiresAt": e,
                "effect": "read",
                "priceMicros": 0,
                "etaMs": 0,
                "retentionSeconds": 0,
                "requiredContext": [],
                "skill": LOOKUP,
            },
        ):
            home.delegate(LOOKUP, {"query": "one"})
            with self.assertRaises(ProtocolError):
                home.delegate(LOOKUP, {"query": "two"})

    def test_incomplete_body(self):
        with patch("http.client.HTTPSConnection") as client:
            res = client.return_value.getresponse.return_value.__enter__.return_value
            res.status = 200
            res.length = 100
            res.read.return_value = b"{}"
            res.getheader.side_effect = lambda k, default: {
                "Content-Type": "application/json"
            }.get(k, default)
            with self.assertRaises(ProtocolError):
                transport.request("https://fixture.example", 1)

    def test_asgi_binding(self):
        app = asgi_app(provider(), "https://provider.example")

        async def invoke(body, headers):
            responses = []

            async def receive():
                return {"type": "http.request", "body": body}

            async def send(message):
                responses.append(message)

            scope = {
                "type": "http",
                "method": "POST",
                "path": w.SEND,
                "headers": headers,
            }
            await app(scope, receive, send)
            return responses[0]["status"], json.loads(responses[1]["body"])

        headers = [
            (b"a2a-version", b"1.0"),
            (b"a2a-extensions", w.EXT.encode()),
            (b"authorization", ("Bearer " + A).encode()),
            (b"content-type", w.MIME.encode()),
        ]
        body = w.encode(w.envelope(Policy().propose(LOOKUP)))
        self.assertEqual(asyncio.run(invoke(body, headers))[0], 200)
        self.assertEqual(asyncio.run(invoke(body, headers + [headers[2]]))[0], 400)
        self.assertEqual(asyncio.run(invoke(b"x" * (w.LIMIT + 1), headers))[0], 413)
