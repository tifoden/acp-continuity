"""Local recovery and scope isolation, including a real interrupted process."""

import os
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from acp_continuity import (
    NoMatch,
    OutcomeUnknown,
    Peer,
    Policy,
    ProtocolError,
    Provider,
    Router,
    Skill,
    current_call,
    serve,
    transport,
)
from acp_continuity import wire as w
from acp_continuity.operations import OperationBlocked, OperationGuard, new_operation_id
from acp_continuity.provider import Refusal

SKILL = "org.example.reserve.v1"
OTHER = "org.example.release.v1"
ALICE = "alice-private-principal"
A, B = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
POLICY = Policy(effect="write", max_retention_s=600, allowed_context=("zone",))
CONTEXT = {"zone": "private-location"}


def service(handler, guard=None, *, observe=None):
    skills = []
    for name in (SKILL, OTHER):
        skill = Skill(
            name,
            "Book",
            handler,
            effect="write",
            retention_s=600,
            required_context=("zone",),
            locales=("en", "ko"),
        )
        if guard:
            skill = guard.protect(skill)
        if observe is not None:

            def traced(data, ctx, call=skill.handler):
                try:
                    return call(data, ctx)
                except OperationBlocked as exc:
                    observe.append(str(exc))
                    raise

            skill = replace(skill, handler=traced)
        skills.append(skill)
    return Provider(
        "Bookings",
        skills,
        {A: ALICE, B: "bob"},
        grants={ALICE: [SKILL, OTHER], "bob": [SKILL, OTHER]},
    )


def issue(provider, token=A, skill=SKILL, locale="en"):
    request = w.envelope(replace(POLICY, locale=locale).propose(skill))
    result = provider.dispatch("Bearer " + token, request)
    _, offer = w.unpack(result, reply_to=request["message"]["messageId"])
    return offer["offerId"]


def submit(
    provider, data, *, offer=None, token=A, skill=SKILL, context=CONTEXT, locale="en"
):
    request = w.envelope(
        {
            "op": "accept",
            "offerId": offer or issue(provider, token, skill, locale),
            "input": data,
            "context": context,
        }
    )
    try:
        provider.dispatch("Bearer " + token, request)
        return 200
    except Refusal as exc:
        return exc.status


class Operations(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "operations.sqlite"
        self.secret = secrets.token_bytes(32)
        self.guard = OperationGuard.create(self.path, secret=self.secret)
        self.key = new_operation_id(valid_for_s=300)
        self.scope = {"principal": ALICE, "skill": SKILL, "operation_id": self.key}
        self.data = {"operationId": self.key, "item": {"a": "private-item", "b": 2}}
        self.calls = []

    def book(self, data, ctx):
        self.calls.append(current_call())
        return {"receipt": "private-receipt"}

    def reopen(self):
        return OperationGuard(self.path, secret=self.secret)

    def test_baseline_one_offer_and_two_fresh_offers(self):
        provider = service(self.book)
        offer = issue(provider)
        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(
                pool.map(lambda _: submit(provider, self.data, offer=offer), range(64))
            )
        self.assertEqual(results.count(200), 1)
        self.assertEqual(results.count(404), 63)
        self.assertEqual(len(self.calls), 1)
        self.calls.clear()
        self.assertEqual([submit(provider, self.data) for _ in range(2)], [200, 200])
        self.assertEqual(len({call.offer_id for call in self.calls}), 2)

    def test_many_fresh_offers_across_independent_instances(self):
        peers = [service(self.book, self.reopen()) for _ in range(4)]
        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(
                pool.map(lambda n: submit(peers[n % 4], self.data), range(64))
            )
        self.assertEqual(results.count(200), 1)
        self.assertEqual(results.count(502), 63)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.reopen().status(**self.scope).state, "completed")

    def test_scope_and_canonical_payload(self):
        reasons = []
        peer = service(self.book, self.guard, observe=reasons)
        self.assertEqual(submit(peer, self.data), 200)
        reordered = {"item": {"b": 2, "a": "private-item"}, "operationId": self.key}
        self.assertEqual(submit(peer, reordered), 502)
        self.assertEqual(submit(peer, dict(self.data, item="different")), 502)
        self.assertEqual(submit(peer, self.data, context={"zone": "other"}), 502)
        self.assertEqual(submit(peer, self.data, locale="ko"), 502)
        self.assertEqual(reasons, ["completed", "conflict", "conflict", "conflict"])
        self.assertIsNone(self.guard.status(**dict(self.scope, principal="bob")))
        self.assertIsNone(self.guard.status(**dict(self.scope, skill=OTHER)))
        self.assertEqual(submit(peer, self.data, token=B), 200)
        self.assertEqual(submit(peer, self.data, skill=OTHER), 200)
        self.assertEqual(
            submit(
                peer, dict(self.data, operationId=new_operation_id(valid_for_s=300))
            ),
            200,
        )
        self.assertEqual(len(self.calls), 4)

    def test_http_router_and_retention(self):
        with serve(service(self.book, self.guard)) as origin:
            home = Router([Peer(origin, A)], allow_loopback=True)

            def delegate(policy):
                return home.delegate(
                    SKILL,
                    self.data,
                    memory=CONTEXT,
                    policy=policy,
                    approve=lambda review: review.input == self.data,
                )

            with self.assertRaises(NoMatch):
                delegate(replace(POLICY, max_retention_s=0))
            result = delegate(POLICY)
            self.assertEqual(result.output, {"receipt": "private-receipt"})
            with self.assertRaises(OutcomeUnknown) as duplicate:
                delegate(POLICY)
            self.assertNotEqual(result.offer["offerId"], duplicate.exception.offer_id)
        self.assertEqual(len(self.calls), 1)
        for value in (
            A,
            ALICE,
            SKILL,
            self.key,
            "private-item",
            "private-location",
            "private-receipt",
            self.calls[0].offer_id,
            self.calls[0].message_id,
        ):
            self.assertNotIn(value.encode(), self.path.read_bytes())
        self.assertNotIn(self.secret, self.path.read_bytes())

    def test_reply_lost_after_completion_is_recoverable_without_a_retry(self):
        send = transport.request

        def lose_result(origin, timeout, body=None, token=""):
            response = send(origin, timeout, body, token)
            if body and w.unpack(w.decode(body))[1]["op"] == "accept":
                raise TimeoutError("Simulate a lost response after the server replied")
            return response

        with serve(service(self.book, self.guard)) as origin:
            home = Router([Peer(origin, A)], allow_loopback=True)
            with (
                patch.object(transport, "request", side_effect=lose_result),
                self.assertRaises(OutcomeUnknown) as lost,
            ):
                home.delegate(
                    SKILL,
                    self.data,
                    memory=CONTEXT,
                    policy=POLICY,
                    approve=lambda review: review.input == self.data,
                )
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(lost.exception.offer_id, self.calls[0].offer_id)
        self.assertEqual(lost.exception.message_id, self.calls[0].message_id)
        self.assertEqual(self.reopen().status(**self.scope).state, "completed")

    def test_live_claim_visible_before_handler_finishes(self):
        started, release = threading.Event(), threading.Event()

        def hold(data, ctx):
            started.set()
            if not release.wait(10):
                raise TimeoutError
            return self.book(data, ctx)

        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(submit, service(hold, self.guard), self.data)
            try:
                self.assertTrue(started.wait(3))
                self.assertEqual(
                    self.reopen().status(**self.scope).state, "in_progress"
                )
                self.assertEqual(submit(service(self.book, self.guard), self.data), 502)
            finally:
                release.set()
            self.assertEqual(pending.result(), 200)
        self.assertEqual(len(self.calls), 1)

    def test_interrupted_process_requires_explicit_reconciliation(self):
        child = subprocess.run(
            [
                sys.executable,
                "-B",
                str(Path(__file__).resolve()),
                "interrupt",
                str(self.path),
                self.key,
            ],
            input=self.secret,
            timeout=15,
            check=False,
        )
        self.assertEqual(child.returncode, 23)
        guard = self.reopen()
        self.assertEqual(guard.status(**self.scope).state, "in_progress")
        self.assertEqual(submit(service(self.book, guard), self.data), 502)
        guard.resolve(**self.scope, expected="in_progress", outcome="not_applied")
        self.assertEqual(guard.status(**self.scope).state, "not_applied")
        self.assertEqual(submit(service(self.book, guard), self.data), 502)
        self.assertEqual(self.calls, [])

    def test_handler_loses_reply_and_later_resolves(self):
        def lost(data, ctx):
            self.book(data, ctx)
            raise TimeoutError

        self.assertEqual(submit(service(lost, self.guard), self.data), 502)
        guard = self.reopen()
        self.assertEqual(guard.status(**self.scope).state, "unknown")
        self.assertEqual(submit(service(self.book, guard), self.data), 502)
        with self.assertRaises(OperationBlocked):
            guard.resolve(**self.scope, expected="in_progress", outcome="not_applied")
        guard.resolve(**self.scope, expected="unknown", outcome="completed")
        with self.assertRaises(OperationBlocked):
            guard.resolve(**self.scope, expected="unknown", outcome="not_applied")
        self.assertEqual(self.reopen().status(**self.scope).state, "completed")
        self.assertEqual(len(self.calls), 1)

    def test_invalid_handler_output_keeps_claim(self):
        peer = service(lambda data, ctx: {"illegal": float("nan")}, self.guard)
        self.assertEqual(submit(peer, self.data), 502)
        self.assertEqual(self.guard.status(**self.scope).state, "unknown")
        self.assertEqual(submit(service(self.book, self.guard), self.data), 502)
        self.assertEqual(self.calls, [])

    def test_expiry_and_clock_rollback_never_reopen_a_key(self):
        peer = service(self.book, self.guard)
        self.assertEqual(submit(peer, self.data), 200)
        expiry = self.guard.status(**self.scope).expires_at
        with patch("time.time", return_value=expiry):
            self.guard.prune()
        # Back on the original clock, after physical removal of the record.
        self.assertIsNone(self.reopen().status(**self.scope))
        self.assertEqual(submit(peer, self.data), 502)
        self.assertEqual(len(self.calls), 1)

    def test_reject_missing_malformed_expired_or_excessive_window(self):
        with self.assertRaises(ProtocolError):
            self.guard.protect(Skill(SKILL, "Book", self.book))
        with self.assertRaises(ProtocolError):
            new_operation_id(valid_for_s=True)
        peer = service(self.book, self.guard)
        self.assertEqual(submit(peer, {}), 502)
        now = int(time.time())
        for key in (
            None,
            12,
            [],
            "invalid",
            "0" + self.key,
            f"{now}.{w.uid()}",
            f"{now + 700}.{w.uid()}",
        ):
            self.assertEqual(submit(peer, {"operationId": key}), 502)
        self.assertEqual(self.calls, [])

    def test_missing_file_and_wrong_secret_fail_closed(self):
        with self.assertRaises(FileExistsError):
            OperationGuard.create(self.path, secret=self.secret)
        with self.assertRaises(ValueError):
            OperationGuard(self.path, secret=secrets.token_bytes(32))
        self.path.unlink()
        with self.assertRaises(sqlite3.OperationalError):
            self.reopen()
        self.assertEqual(submit(service(self.book, self.guard), self.data), 502)
        self.assertFalse(self.path.exists())
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    if sys.argv[1:2] == ["interrupt"]:
        guard = OperationGuard(sys.argv[2], secret=sys.stdin.buffer.read())
        peer = service(lambda data, ctx: os._exit(23), guard)
        submit(
            peer, {"operationId": sys.argv[3], "item": {"a": "private-item", "b": 2}}
        )
        sys.exit(1)
    unittest.main()
