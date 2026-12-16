"""Exercise the real loopback console and broker without contacting bot services."""

import json
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch
from uuid import UUID

try:
    import httpx2
    import uvicorn  # noqa: F401
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("ACP Connect requires mcp==2.3.0") from None

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hooks
from backend import Backend
from connect import console, serve
from hooks import Hook
from relay import RelayError

GROK = "https://alerts.grok.com/events"
ORCA = "https://hooks.orca.dev/inbox/opaque-url-token"
KEY = "fake-key-for-loopback-tests"
REQUEST = {"question": "What is 117 + 24?", "domain": "coding", "request_id": "q1"}


class ConsoleTests(unittest.TestCase):
    def setUp(self):
        # Keep the fake in place through shutdown, including queued callbacks.
        self.wake = self.enterContext(
            patch.object(Hook, "wake", autospec=True, return_value="accepted")
        )
        self.backend = Backend(public_url="https://relay.example/mcp")
        self.addCleanup(self.backend.close)
        self.owner = self.backend.owner
        self.sender = self.backend.tokens["grok"]
        self.recipient = self.backend.tokens["orca"]
        port, _ = self.enterContext(serve(lambda p: console(self.backend, p), 0))
        self.origin = f"http://127.0.0.1:{port}"
        self.http = self.enterContext(
            httpx2.Client(base_url=self.origin, trust_env=False, timeout=5)
        )

    def api(self, path, token, body=None, *, status=200, **headers):
        if token:
            headers["Authorization"] = "Bearer " + token
        if body is None:
            response = self.http.get(path, headers=headers)
        else:
            response = self.http.post(path, headers=headers, json=body)
        self.assertEqual(response.status_code, status, path)
        self.assertEqual(response.headers["cache-control"], "no-store")
        if status != 200:
            for secret in (self.owner, self.sender, self.recipient, GROK, ORCA, KEY):
                self.assertNotIn(secret, response.text)
            return
        return response.json()

    def bot(self, token, action, status=200, **args):
        return self.api("/call", token, {"action": action, "args": args}, status=status)

    def install(self):
        for agent, url, key in (("grok", GROK, KEY), ("orca", ORCA, "")):
            self.api(
                "/admin/hook", self.owner, {"agent": agent, "url": url, "key": key}
            )

    def test_approval_and_notifications(self):
        # Wait for actual notification futures at each boundary, without sleeps.
        futures = []
        submit = self.backend._work.submit

        def track(*args):
            future = submit(*args)
            futures.append(future)
            return future

        def notified(expected):
            for future in futures:
                future.result(timeout=5)
            self.assertEqual(self.wake.call_args_list, expected)

        self.enterContext(patch.object(self.backend._work, "submit", side_effect=track))
        self.install()
        pending = self.bot(self.sender, "delegate", **REQUEST)
        self.assertEqual(pending["status"], "pending")
        jid = pending["id"]
        self.assertEqual(UUID(jid).version, 4)
        self.assertEqual(self.bot(self.sender, "delegate", **REQUEST), pending)
        self.bot(self.sender, "approve", 400, job_id=jid)
        self.assertEqual(
            self.bot(self.recipient, "claim", job_id=jid), {"status": "empty"}
        )
        notified([])

        approved = self.api("/admin/approve", self.owner, {"job_id": jid})
        self.assertEqual(approved["status"], "queued")
        inbox = call(Hook("orca", ORCA), "inbox", jid)
        notified([inbox])
        self.assertEqual(self.bot(self.sender, "delegate", **REQUEST), approved)
        self.api("/admin/approve", self.owner, {"job_id": jid}, status=400)
        notified([inbox])

        claimed = self.bot(self.recipient, "claim", job_id=jid)
        self.assertEqual(claimed["question"], REQUEST["question"])
        self.bot(self.recipient, "complete", job_id=jid, answer="141")
        self.bot(self.recipient, "complete", 400, job_id=jid, answer="142")
        self.bot(self.recipient, "result", 400, job_id=jid)
        answer = self.bot(self.sender, "result", job_id=jid)
        self.assertEqual(answer["answer"], "141")
        self.assertEqual(self.bot(self.sender, "delegate", **REQUEST)["id"], jid)
        notified([inbox, call(Hook("grok", GROK, KEY), "result", jid)])

    def test_no_credentials_in_jobs_or_errors(self):
        self.install()
        for secret in (self.owner, self.sender, self.recipient, GROK, ORCA, KEY):
            self.bot(
                self.sender, "delegate", 400, **dict(REQUEST, question="send " + secret)
            )
        self.assertEqual(self.backend.state()["jobs"], [])
        self.wake.side_effect = OSError(ORCA)
        job = self.api("/admin/submit", self.owner, REQUEST)
        self.backend._work.shutdown(wait=True)
        self.wake.assert_called_once_with(Hook("orca", ORCA), "inbox", job["id"])
        state = self.api("/admin/state", self.owner)
        self.assertEqual(state["jobs"][0]["notification"], "inbox unconfirmed")
        self.assertEqual(state["jobs"][0]["status"], "queued")
        for secret in (
            self.owner,
            self.sender,
            self.recipient,
            GROK,
            ORCA,
            KEY,
            REQUEST["question"],
        ):
            self.assertNotIn(secret, json.dumps(state))

    def test_notification_rechecks_cancellation_and_disconnect(self):
        self.install()
        # Run pending work only after its job or destination becomes invalid.
        with patch.object(self.backend._work, "submit") as schedule:
            job = self.api("/admin/submit", self.owner, REQUEST)
            self.api("/admin/cancel", self.owner, {"job_id": job["id"]})
            self.api("/admin/submit", self.owner, dict(REQUEST, request_id="q2"))
            self.assertEqual(schedule.call_count, 2)
            worker, *args = schedule.call_args_list[0].args
            worker(*args)
            self.api("/admin/hook", self.owner, {"agent": "orca", "url": "", "key": ""})
            worker, *args = schedule.call_args_list[1].args
            worker(*args)
            self.wake.assert_not_called()

    def test_loopback_and_owner_boundaries(self):
        with tempfile.TemporaryDirectory() as directory:
            self.backend.profiles(Path(directory), self.origin)
            setup = self.api("/admin/setup/grok", self.owner, Origin=self.origin)
            self.assertEqual(setup["token"], self.sender)
            self.assertNotIn(self.owner, json.dumps(setup))
            self.assertNotIn(self.recipient, json.dumps(setup))
            self.api("/admin/setup/unknown", self.owner, status=400)
            for token in (None, "unknown", self.sender, self.recipient):
                self.api("/admin/state", token, status=401)
                self.api("/admin/setup/grok", token, status=401)
                self.api(
                    "/admin/hook",
                    token,
                    {"agent": "orca", "url": ORCA, "key": ""},
                    status=401,
                )
                self.api("/admin/submit", token, REQUEST, status=401)
        for token in (None, "unknown", self.owner):
            self.bot(token, "routes", 401)
        with self.assertRaises(RelayError):
            self.backend.invoke("unknown", "routes", {})
        self.bot(self.sender, "routes", 400, actor="owner")
        self.api("/admin/state?debug=1", self.owner, status=400)
        for name, value, status in (
            ("Origin", self.origin, 403),
            ("Authorization", "Bearer " + self.owner, 401),
        ):
            headers = [
                ("Authorization", "Bearer " + self.owner),
                ("Origin", self.origin),
            ]
            response = self.http.get("/admin/state", headers=[*headers, (name, value)])
            self.assertEqual(response.status_code, status)
        for host in ("localhost:1234", "relay.example", "127.0.0.1"):
            self.api("/admin/state", self.owner, Host=host, status=400)
        for origin in ("null", "https://relay.example", "http://localhost"):
            self.api("/admin/submit", self.owner, REQUEST, Origin=origin, status=403)
            self.api(
                "/call",
                self.sender,
                {"action": "routes", "args": {}},
                Origin=origin,
                status=403,
            )
        self.assertEqual(self.backend.state()["jobs"], [])
        self.wake.assert_not_called()


class HookTests(unittest.TestCase):
    def test_grok_routine_scope(self):
        url = "https://api2.cursor.sh/automations/webhook/" + str(UUID(int=1))
        self.assertEqual(Hook("grok", url, KEY).url, url)
        for other in (
            url + "?extra=1",
            url + "/",
            url[:-1],
            url.replace("api2.", "sub.api2."),
            url.replace("automations", "other"),
            url.replace(".sh/", ".sh.example/"),
        ):
            with self.subTest(url=other), self.assertRaises(ValueError):
                Hook("grok", other, KEY)
        with self.assertRaises(ValueError):
            Hook("orca", url)

    def test_destination_and_key_policy(self):
        for url in (
            "http://grok.com/events",
            "https://grok.com/",
            "https://grok.com:443/events",
            "https://localhost/events",
            "https://127.0.0.1/events",
            "https://user@grok.com/events",
            "https://grok.com.example/events",
            "https://notgrok.com/events",
            "https://.grok.com/events",
            "https://-x.grok.com/events",
            "https://x-.grok.com/events",
            "https://x..grok.com/events",
            "https://grok.com/events#fragment",
            GROK + "\r\n",
            ORCA,
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                Hook("grok", url, KEY)
        for agent, url, key in (
            ("grok", GROK, ""),
            ("grok", GROK, "short"),
            ("grok", GROK, "Bearer " + KEY),
            ("grok", GROK, KEY + "\n"),
            ("orca", ORCA, KEY),
            ("orca", GROK, ""),
            ("unknown", GROK, KEY),
        ):
            with self.assertRaises(ValueError):
                Hook(agent, url, key)
        self.assertNotIn(KEY, repr(Hook("grok", GROK, KEY)))
        self.assertNotIn(ORCA, repr(Hook("orca", ORCA)))

    def setUp(self):
        # Replace only hooks.py's references. No DNS lookup or socket can escape.
        self.net = self.enterContext(patch.object(hooks, "socket"))
        self.tls = self.enterContext(patch.object(hooks, "ssl"))
        self.https = self.enterContext(patch.object(hooks, "HTTPSConnection"))
        self.resolved = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 443))
        self.net.getaddrinfo.return_value = [self.resolved]

    def test_mixed_dns_answers_block_delivery(self):
        for addr in ("127.0.0.1", "192.168.0.1", "::1", "fe80::1", "224.0.0.1"):
            self.net.getaddrinfo.return_value = [
                self.resolved,
                (*self.resolved[:4], (addr, 443)),
            ]
            self.assertEqual(Hook("orca", ORCA).wake("inbox", "id"), "blocked")
        self.net.socket.assert_not_called()
        self.https.return_value.request.assert_not_called()

    def test_minimal_notice_and_no_redirect(self):
        jid = "87df55e2-7b34-4200-b54d-890ebe9be260"
        for hook, event, host, path, status, expected in (
            (
                Hook("grok", GROK, KEY),
                "result",
                "alerts.grok.com",
                "/events",
                307,
                "unconfirmed",
            ),
            (
                Hook("orca", ORCA),
                "inbox",
                "hooks.orca.dev",
                "/inbox/opaque-url-token",
                204,
                "accepted",
            ),
        ):
            self.https.reset_mock()
            self.net.reset_mock()
            self.tls.reset_mock()
            connection = self.https.return_value
            response = connection.getresponse.return_value
            response.status = status
            response.getheader.return_value = "https://redirect.example/"
            self.assertEqual(hook.wake(event, jid), expected)
            self.https.assert_called_once_with(host, timeout=6)
            raw = self.net.socket.return_value.__enter__.return_value
            raw.connect.assert_called_once_with(self.resolved[4])
            self.tls.create_default_context.return_value.wrap_socket.assert_called_once_with(
                raw, server_hostname=host
            )
            connection.request.assert_called_once()
            args, kwargs = connection.request.call_args
            self.assertEqual(args, ("POST", path))
            self.assertEqual(
                json.loads(kwargs["body"]), {"event": event, "job_id": jid}
            )
            headers = {"Content-Type": "application/json"}
            if hook.agent == "grok":
                headers["Authorization"] = "Bearer " + KEY
            self.assertEqual(kwargs["headers"], headers)
            connection.close.assert_called_once()


if __name__ == "__main__":
    unittest.main(verbosity=2)
