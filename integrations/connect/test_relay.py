"""Exercise ACP Connect with real loopback ACP providers. No accounts required."""

import json
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / "src")]
from acp_continuity import transport

import relay
from relay import Relay, RelayError

AGENTS = {"grok": ["general"], "orca": ["general", "coding"], "other": ["general"]}
QUESTION = "Compare café hours in 서울. となりの店も。"
META = {
    "id",
    "sender",
    "recipient",
    "domain",
    "request_id",
    "status",
    "created_at",
    "expires_at",
}


def race(fn, count=12):
    """Run the same operation from simultaneous callers."""
    barrier = threading.Barrier(count, timeout=5)

    def call(_):
        barrier.wait()
        return fn()

    with ThreadPoolExecutor(max_workers=count) as pool:
        return list(pool.map(call, range(count)))


class RelayTests(unittest.TestCase):
    def start(self, **options):
        app = Relay(AGENTS, **options)
        self.addCleanup(app.close)
        return app

    def test_approval_and_wire_disclosure(self):
        app = self.start(require_approval=True)
        request = transport.request
        transcript = []
        request_id = "private-sender-retry-key"

        def record(origin, timeout, body=None, token=""):
            result = request(origin, timeout, body, token)
            if body is not None:
                part = json.loads(body)["message"]["parts"][0]["data"]
                response = result["message"]["parts"][0]["data"]
                transcript.append((origin, part, response))
            return result

        with patch.object(transport, "request", record):
            self.assertEqual(app.target("grok", "general"), "orca")
            job, created = app.submit("grok", "general", QUESTION, request_id)
            self.assertTrue(created)
            self.assertEqual(set(job), META)
            self.assertEqual(job["status"], "pending")
            job_id = job["id"]
            self.assertEqual(app.result("owner", job_id), {**job, "question": QUESTION})
            self.assertEqual(app.result("grok", job_id), job)
            self.assertEqual(app.list_jobs("orca"), [])
            self.assertIsNone(app.claim("orca", job_id))
            for actor in ("grok", "orca", "other"):
                with self.assertRaises(RelayError):
                    app.approve(actor, job_id)
            self.assertEqual(transcript, [])
            queued = app.approve("owner", job_id)
            self.assertEqual(queued, {**job, "status": "queued"})
            self.assertNotIn("request_id", app.list_jobs("orca")[0])
            with self.assertRaises(RelayError):
                app.approve("owner", job_id)
            same = app.submit("grok", "general", QUESTION, request_id)
            self.assertEqual(same, (queued, False))

        self.assertEqual(len(transcript), 3)
        self.assertNotIn(request_id, json.dumps(transcript))
        for origin, proposal, offer in transcript[:2]:
            self.assertEqual((proposal["op"], offer["op"]), ("propose", "offer"))
            self.assertEqual(proposal["effect"], "write")
            self.assertNotIn(QUESTION, json.dumps(proposal, ensure_ascii=False))
            self.assertNotIn("input", proposal)
            self.assertEqual(offer["retentionSeconds"], app.ttl)
        self.assertEqual(len({row[0] for row in transcript[:2]}), 2)
        destination, acceptance, reply = transcript[-1]
        self.assertEqual(destination, app._peers["orca"]["grok"].origin)
        self.assertEqual((acceptance["op"], reply["op"]), ("accept", "result"))
        self.assertEqual(acceptance["input"]["question"], QUESTION)
        self.assertEqual(acceptance["context"], {})
        self.assertEqual(reply["output"]["jobId"], job_id)
        self.assertNotIn(QUESTION, json.dumps(reply, ensure_ascii=False))
        self.assertEqual(
            app._jobs[job_id].receipt,
            (destination, acceptance["offerId"], reply["inReplyTo"]),
        )

    def test_bidirectional_scoping_and_isolation(self):
        app = self.start()
        job, created = app.submit("grok", "coding", QUESTION, "one")
        self.assertTrue(created)
        self.assertEqual(job["recipient"], "orca")
        key = job["id"]
        job["recipient"] = "other"
        self.assertEqual(app.list_jobs("other"), [])
        self.assertIsNone(app.claim("other", key))
        self.assertIsNone(app.claim("grok"))
        with self.assertRaises(RelayError):
            app.claim("owner")
        with self.assertRaises(RelayError):
            app.complete("orca", key, "premature")
        claim = app.claim("orca", key)
        self.assertEqual(claim["question"], QUESTION)
        self.assertEqual(set(claim), (META - {"request_id"}) | {"question"})
        self.assertEqual(claim["status"], "claimed")
        self.assertIsNone(app.claim("orca"))
        for actor in ("owner", "grok", "other"):
            with self.assertRaises(RelayError):
                app.complete(actor, key, "forged")
        for actor in ("orca", "other"):
            with self.assertRaises(RelayError):
                app.cancel(actor, key)
        completed = app.complete("orca", key, "answer")
        self.assertEqual(set(completed), META - {"request_id"})
        receipt = {**completed, "request_id": "one"}
        self.assertEqual(completed["status"], "completed")
        with self.assertRaises(RelayError):
            app.complete("orca", key, "overwrite")
        with self.assertRaises(RelayError):
            app.cancel("grok", key)
        for actor in ("orca", "other", "unknown"):
            with self.assertRaises(RelayError):
                app.result(actor, key)
        self.assertEqual(app.result("grok", key), {**receipt, "answer": "answer"})
        self.assertEqual(
            app.result("owner", key),
            {**receipt, "answer": "answer", "question": QUESTION},
        )
        self.assertEqual(app.list_jobs("orca"), [completed])
        self.assertEqual(app.list_jobs("owner"), [receipt])

        # Request IDs are local to an authenticated sender, not global.
        reverse, _ = app.submit("orca", "general", "reverse", "one")
        self.assertEqual(reverse["recipient"], "grok")
        self.assertEqual(app.claim("grok")["question"], "reverse")
        app.complete("grok", reverse["id"], "back")
        self.assertEqual(app.result("orca", reverse["id"])["answer"], "back")
        self.assertEqual(app.list_jobs("grok")[-1], receipt)
        with self.assertRaises(RelayError):
            app.submit("orca", "coding", "self", "loop")

    def test_concurrent_submit_claim_and_approval(self):
        app = self.start(require_approval=True)
        results = race(lambda: app.submit("grok", "coding", QUESTION, "ticket:1"))
        self.assertEqual(sum(created for _, created in results), 1)
        job_id = results[0][0]["id"]
        self.assertTrue(all(job["id"] == job_id for job, _ in results))

        def approve():
            try:
                return app.approve("owner", job_id)
            except RelayError:
                return None

        self.assertEqual(sum(bool(item) for item in race(approve)), 1)
        claims = race(lambda: app.claim("orca", job_id))
        self.assertEqual(sum(bool(item) for item in claims), 1)
        self.assertEqual(len(app.list_jobs("owner")), 1)
        for domain, question in [("coding", QUESTION + " "), ("general", QUESTION)]:
            with self.assertRaisesRegex(RelayError, "conflict"):
                app.submit("grok", domain, question, "ticket:1")

    def test_cancel_and_owner_fast_path(self):
        app = self.start(require_approval=True)
        for status in ("pending", "queued", "claimed"):
            job, _ = app.submit("grok", "coding", QUESTION, status)
            key = job["id"]
            if status != "pending":
                app.approve("owner", key)
            if status == "claimed":
                app.claim("orca", key)
            cancelled = app.cancel("owner" if status == "claimed" else "grok", key)
            self.assertEqual(cancelled["status"], "cancelled")
            self.assertEqual(app.result("owner", key), cancelled)
            self.assertEqual(
                app.submit("grok", "coding", QUESTION, status), (cancelled, False)
            )
            self.assertIsNone(app.claim("orca", key))
            with self.assertRaises(RelayError):
                app.complete("orca", key, "late")
            with self.assertRaises(RelayError):
                app.approve("owner", key)
        self.assertEqual(len(app.list_jobs("orca")), 2)  # never see a rejected preview
        sent, _ = app.submit("owner", "general", QUESTION, "direct")
        self.assertEqual(sent["status"], "queued")
        self.assertEqual(app.claim("grok")["id"], sent["id"])

    def test_idle_expiry_purges_content(self):
        app = self.start(ttl=1)
        done, _ = app.submit("grok", "coding", QUESTION, "ok")
        app.claim("orca")
        app.complete("orca", done["id"], "temporary")
        wait, _ = app.submit("grok", "coding", QUESTION, "waiting")
        # Observe the reaper without invoking any relay method to trigger it.
        until = time.monotonic() + 4
        while app._jobs[wait["id"]].status != "expired" and time.monotonic() < until:
            time.sleep(0.02)
        for item in (done, wait):
            stored = app._jobs[item["id"]]
            self.assertEqual(stored.status, "expired")
            self.assertIsNone(stored.answer)
            self.assertIsNone(stored.question)
            self.assertEqual(
                app.result("owner", item["id"]), {**item, "status": "expired"}
            )
        self.assertIsNone(app.claim("orca"))

    def test_capacity_close_and_invalid_values(self):
        for args in (
            {},
            {"owner": ["general"]},
            {"a": []},
            {"a": ["x", "x"]},
            {"Bad": ["a"]},
            {"a": ["/"]},
        ):
            with self.assertRaises(RelayError):
                Relay(args)
        with self.assertRaises(RelayError):
            Relay(AGENTS, ttl=True)
        app = self.start(require_approval=True)
        for actor, domain, text, request in (
            ("nobody", "coding", "ok", "x"),
            ([], "coding", "ok", "x"),
            ("grok", "missing", "ok", "x"),
            ("grok", "coding", " ", "x"),
            ("grok", "coding", "\ud800", "x"),
            ("grok", "coding", "a" * 4001, "x"),
            ("grok", "coding", "ok", ""),
            ("grok", "coding", "ok", "bad id"),
        ):
            with self.assertRaises(RelayError):
                app.submit(actor, domain, text, request)
        with patch.object(relay, "_CAPACITY", 1):
            first, _ = app.submit("grok", "coding", QUESTION, "first")
            with self.assertRaisesRegex(RelayError, "full"):
                app.submit("grok", "coding", QUESTION, "second")
            original = time.time()
            with patch.object(time, "time", return_value=original + app.ttl + 1):
                app.submit("grok", "coding", QUESTION, "second")
            with self.assertRaises(RelayError):
                app.result("owner", first["id"])
        app.close()
        self.assertEqual(app._jobs, {})
        self.assertFalse(app._sweeper.is_alive())
        with self.assertRaises(RelayError):
            app.submit("owner", "coding", QUESTION, "closed")

    def test_failed_negotiation_pins_recipient(self):
        app = self.start(require_approval=True)
        job, _ = app.submit("grok", "general", QUESTION, "pin")
        request = transport.request

        sent = []

        def skip_first(origin, timeout, body=None, token=""):
            if origin == app._peers["orca"]["grok"].origin:
                raise OSError("Unavailable")
            if body:
                sent.append(body)
            return request(origin, timeout, body, token)

        with (
            patch.object(transport, "request", skip_first),
            self.assertRaises(RelayError),
        ):
            app.approve("owner", job["id"])
        self.assertEqual(len(sent), 1)
        self.assertNotIn(QUESTION.encode(), sent[0])
        self.assertEqual(app.result("owner", job["id"])["status"], "cancelled")
        self.assertEqual(app.list_jobs("other"), [])
        self.assertIsNone(app.claim("orca"))

    def test_wrong_receipt_cannot_release_a_job(self):
        app = self.start(require_approval=True)
        job, _ = app.submit("grok", "coding", QUESTION, "bad-receipt")
        request = transport.request

        def rewrite(origin, timeout, body=None, token=""):
            response = request(origin, timeout, body, token)
            if body and QUESTION.encode() in body:
                response["message"]["parts"][0]["data"]["output"]["recipient"] = "other"
            return response

        with patch.object(transport, "request", rewrite), self.assertRaises(RelayError):
            app.approve("owner", job["id"])
        self.assertIsNotNone(app._jobs[job["id"]].unconfirmed)
        self.assertEqual(app.list_jobs("orca"), [])
        self.assertIsNone(app.claim("other"))

    def test_lost_acceptance_does_not_publish_or_retry(self):
        app = self.start()
        request = transport.request
        calls = []

        def drop_ack(origin, timeout, body=None, token=""):
            result = request(origin, timeout, body, token)
            if body and QUESTION.encode() in body:
                calls.append(origin)
                raise TimeoutError("upstream detail")
            return result

        with patch.object(transport, "request", drop_ack):
            with self.assertRaises(RelayError) as error:
                app.submit("grok", "general", QUESTION, "lost")
            self.assertNotIn("upstream", str(error.exception))
            job, created = app.submit("grok", "general", QUESTION, "lost")
        self.assertFalse(created)
        self.assertEqual(job["status"], "cancelled")
        self.assertEqual(calls, [app._peers["orca"]["grok"].origin])
        self.assertIsNotNone(app._jobs[job["id"]].unconfirmed)
        for recipient in ("orca", "other"):
            self.assertIsNone(app.claim(recipient))
            self.assertEqual(app.list_jobs(recipient), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
