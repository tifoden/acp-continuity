# /// script
# requires-python = ">=3.11"
# dependencies = ["jsonschema==4.25.1"]
# ///
"""Regression tests for the public provider probe, using only disposable loopback data."""

import copy
import io
import json
import secrets
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "src")]
import conformance as c

from acp_continuity import Provider, Skill, serve, transport


class ProbeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.validators = c.load_schema()
        with redirect_stdout(io.StringIO()):
            cls.trace = c.check_fixtures(cls.validators)

    def test_golden_alternatives_have_distinct_operations(self):
        trial = copy.deepcopy(self.trace)
        trial["decline"] = trial["offer"]
        self.assertTrue(self.validators["Reply"].is_valid(trial["decline"]))
        with self.assertRaisesRegex(c.CheckFailure, "expected decline"):
            c.check_trace(trial)

    def test_schema_valid_fixture_drift(self):
        for name, change in [
            ("offer", {"etaMs": 99}),
            ("result", {"output": {"value": "Cafe Terrace"}}),
            ("result", {"priceMicros": 1}),
            ("result", {"inReplyTo": self.trace["propose"]["message"]["messageId"]}),
            ("error", {"code": 404}),
        ]:
            with self.subTest(name=name, change=change):
                trial = copy.deepcopy(self.trace)
                doc = trial[name]
                (doc["error"] if name == "error" else c.payload(doc)).update(change)
                self.assertTrue(self.validators[c.GOLDEN[name]].is_valid(doc))
                with self.assertRaises(c.CheckFailure):
                    c.check_trace(trial)

    def exercise(self, change=None, *, second=True):
        """Change one response in transit, keeping the reference server state intact."""
        first, other = secrets.token_urlsafe(), secrets.token_urlsafe()
        skill = Skill(c.SKILL, "Lookup", lambda data, ctx: {"value": data["query"]})
        provider = Provider("Fixture", [skill], {first: "alice", other: "bob"})
        respond = transport.respond
        requests = {}

        def intercept(*args):
            status, mime, raw = respond(*args)
            if args[-1]:
                requests[probe.step] = json.loads(args[-1])
            if change:
                doc = json.loads(raw)
                status = change(probe.step, status, doc)
                raw = json.dumps(doc).encode()
            return status, mime, raw

        with serve(provider) as origin:
            probe = c.Probe(
                origin,
                True,
                first,
                other if second else None,
                self.validators,
                self.trace,
            )
            with (
                patch.object(transport, "respond", intercept),
                redirect_stdout(io.StringIO()),
            ):
                probe.run()
        return probe, requests

    def test_charset_policy(self):
        for mime in (c.MIME, "application/json"):
            self.assertEqual(c.media_type(mime.upper() + '; CHARSET="UTF-8"'), mime)
            self.assertEqual(c.media_type(mime + "; charset=utf-8"), mime)
            for suffix in ("; charset=iso-8859-1", "; charset=utf-8; charset=utf-8", ", " + mime):
                self.assertIsNone(c.media_type(mime + suffix))

    def test_replay_preserves_the_fresh_query(self):
        for second in (True, False):
            with self.subTest(second=second):
                probe, requests = self.exercise(second=second)
                self.assertEqual(probe.requests, 15 if second else 14)
                self.assertEqual("wrong principal" in requests, second)
                accept = requests["accept"]
                replay = requests["spent offer with fresh message ID"]
                self.assertNotEqual(
                    c.payload(accept)["input"], c.payload(self.trace["accept"])["input"]
                )
                self.assertNotEqual(
                    accept["message"]["messageId"], replay["message"]["messageId"]
                )
                self.assertEqual(c.payload(accept), c.payload(replay))

    def test_unrelated_errors_cannot_count_as_rejection(self):
        for label, code in [
            ("unauthenticated", 400),
            ("unsupported version", 401),
            ("missing extension", 429),
            ("invalid amount", 404),
            ("excess context", 404),
            ("wrong principal", 401),
            ("spent offer with fresh message ID", 400),
        ]:

            def change(step, status, doc, label=label, code=code):
                if step == label:
                    doc["error"]["code"] = code
                    return code
                return status

            with (
                self.subTest(label=label),
                self.assertRaisesRegex(c.CheckFailure, f"got {code}"),
            ):
                self.exercise(change)

    def test_status_and_error_body_must_agree(self):
        def change(step, status, doc):
            if step == "missing extension":
                doc["error"]["code"] = 401
            return status

        with self.assertRaisesRegex(c.CheckFailure, "mismatched error code"):
            self.exercise(change)

    def test_constant_echo_is_not_a_receipt(self):
        def change(step, status, doc):
            if step == "accept":
                c.payload(doc)["output"] = c.payload(self.trace["result"])["output"]
            return status

        with self.assertRaisesRegex(c.CheckFailure, "fixture output mismatch"):
            self.exercise(change)

    def test_expiry_cannot_substitute_for_replay_rejection(self):
        now = c.time.time()

        def change(step, status, doc):
            if step == "accept":
                clock.time.return_value = now + 121
            return status

        with patch.object(c, "time") as clock:
            clock.time.return_value = now
            with self.assertRaisesRegex(c.CheckFailure, "offer no longer valid"):
                self.exercise(change)

    def test_reused_ids(self):
        for field, expected in [("messageId", "message ID"), ("offerId", "offer ID")]:
            first_id = None

            def change(step, status, doc, field=field):
                nonlocal first_id
                if step in ("context test proposal", "proposal"):
                    target = doc["message"] if field == "messageId" else c.payload(doc)
                    if first_id is None:
                        first_id = target[field]
                    else:
                        target[field] = first_id
                return status

            with (
                self.subTest(field=field),
                self.assertRaisesRegex(c.CheckFailure, expected),
            ):
                self.exercise(change)


if __name__ == "__main__":
    unittest.main()
