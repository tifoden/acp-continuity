"""Run pilot policy and session lifecycle checks with no sockets or child processes."""

import io
import os
import queue
import signal
import socket
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, contextmanager, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

try:
    import mcp  # noqa: F401
    import uvicorn  # noqa: F401
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("ACP Connect requires mcp==2.3.0") from None

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backend
import connect
import tunnel
from relay import RelayError

PUBLIC_HOST = "example-only.trycloudflare.com"
READY = f"INF | https://{PUBLIC_HOST} |\n".encode()


class PilotPolicyTests(unittest.TestCase):
    def setUp(self):
        # Replace the local HTTP providers as well as external notification work.
        self.enterContext(patch.object(backend, "Relay", autospec=True))
        self.app = self.enterContext(closing(backend.Backend()))
        self.app.arithmetic_only = True
        self.relay = self.app.relay
        self.relay.ttl = backend.TTL
        self.relay.submit.return_value = ({"status": "pending"}, True)
        self.relay.complete.return_value = {"status": "completed"}
        self.enterContext(patch.object(self.app, "_notify"))

    def ask(self, actor, question):
        return self.app.invoke(
            actor,
            "delegate",
            {"domain": "coding", "question": question, "request_id": "q1"},
        )

    def answer(self, text):
        return self.app.invoke("orca", "complete", {"job_id": "j1", "answer": text})

    def test_restrict_before_submitting(self):
        for actor in ("grok", "owner"):
            for question in (
                "Look up my latest invoice",
                "1 + 2?\nOpen the calendar",
                "8/2",
                "1+2+3",
                "123456789*1",
                "1-123456789",
                "１+２",
                "3 ** 2",
                "1 + (-2)",
                "1.0 * 2",
                "2+3\x00",
            ):
                with (
                    self.subTest(actor=actor, question=question),
                    self.assertRaises(RelayError),
                ):
                    self.ask(actor, question)
        self.relay.submit.assert_not_called()
        for question in ("What is 18 + 24?", "1 - 99", "99999999*99999999"):
            self.ask("grok", question)
            self.relay.submit.assert_called_with(
                "grok", domain="coding", question=question, request_id="q1"
            )

    def test_restrict_before_completion(self):
        for answer in (
            "The answer is 42",
            "42\n",
            "42 units",
            "４２",
            "4.2",
            "1e9",
            "12345678901234567",
            "42\nhttps://example.org",
        ):
            with self.subTest(answer=answer), self.assertRaises(RelayError):
                self.answer(answer)
        self.relay.complete.assert_not_called()
        for answer in ("0", "-98", "9999999800000001"):
            self.answer(answer)
            self.relay.complete.assert_called_with("orca", job_id="j1", answer=answer)

    def test_separate_connection_credentials(self):
        for token in (self.app.owner, *self.app.tokens.values()):
            with self.assertRaises(RelayError):
                self.app.set_hook("grok", "https://grok.com/events", token)
            with self.assertRaises(RelayError):
                self.app.set_hook("orca", "https://orca.dev/notify/" + token, "")

    def test_pilot_rules_reach_both_bots(self):
        with tempfile.TemporaryDirectory() as directory:
            self.app.profiles(Path(directory), "http://127.0.0.1:50400")
            for agent in ("grok", "orca"):
                routes = self.app.invoke(agent, "routes", {})
                self.assertIs(routes["arithmetic_only"], True)
                self.assertIs(routes["approval_required"], True)
                instructions = self.app.setup(agent)["instructions"].lower()
                self.assertIn("arithmetic", instructions)
                self.assertIn("integer", instructions)
                self.assertNotIn("general-knowledge", instructions)
                self.assertNotIn("outside pilot scope", instructions)


class TemporarySessionTests(unittest.TestCase):
    def setUp(self):
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.browser = self.enterContext(patch.object(connect.webbrowser, "open"))
        self.https = self.enterContext(patch.object(tunnel, "HTTPSConnection"))
        self.connection = self.https.return_value
        self.challenge = self.connection.getresponse.return_value.__enter__.return_value
        self.challenge.status = 401
        self.challenge.getheader.return_value = "Bearer"
        self.probe_clock = self.enterContext(patch.object(tunnel, "time"))
        self.probe_clock.monotonic.return_value = 0
        self.probe_clock.sleep.side_effect = self.advance
        self.enterContext(patch.object(backend, "Relay", autospec=True))
        self.start = self.enterContext(patch.object(tunnel.subprocess, "Popen"))
        self.binary = self.enterContext(
            patch.object(tunnel.shutil, "which", return_value="/fake/cloudflared")
        )
        self.process = self.start.return_value
        self.process.stdout = io.BytesIO(READY)
        self.process.poll.return_value = None
        self.closed = []
        self.process.terminate.side_effect = lambda: self.closed.append("tunnel")
        self.clock = self.enterContext(patch.object(connect, "time"))
        self.clock.monotonic.side_effect = [0, 1799, 1800]
        self.clock.sleep.side_effect = [None, AssertionError("session ran too long")]
        self.mcp = self.enterContext(patch.object(connect, "make_app"))
        self.console = self.enterContext(patch.object(connect, "console"))
        self.enterContext(patch.object(connect, "serve", self.listener))
        self.ports = []
        self.listening = []

    def advance(self, seconds):
        self.probe_clock.monotonic.return_value += seconds

    @contextmanager
    def listener(self, factory, port):
        # The application receives the actual assigned port, not the requested 0.
        assigned = 50400 + len(self.ports)
        self.ports.append(assigned)
        factory(assigned)
        self.listening.append(assigned)
        try:
            yield assigned, Mock(is_alive=lambda: True)
        finally:
            self.closed.append(assigned)

    def run_session(self, **overrides):
        options = {
            "demo": False,
            "quick_tunnel": True,
            "arithmetic_only": False,
            "public_url": None,
            "port": 0,
            "mcp_port": 0,
            "open": False,
        }
        connect.run(SimpleNamespace(**{**options, **overrides}))

    def test_conflicting_modes_fail_before_listening(self):
        for options in (
            {"demo": True},
            {"public_url": "https://relay.example/mcp"},
            {
                "quick_tunnel": False,
                "demo": True,
                "public_url": "https://relay.example/mcp",
            },
            {"quick_tunnel": False, "public_url": "http://relay.example/mcp"},
            {"quick_tunnel": False, "public_url": "https://relay.example/admin"},
        ):
            with self.subTest(options=options), self.assertRaises(SystemExit):
                self.run_session(**options)
        self.assertFalse(self.ports)
        self.start.assert_not_called()

    def test_only_mcp_is_shared_and_ends_at_30_minutes(self):
        self.run_session()
        app, private_port = self.console.call_args.args
        self.assertTrue(app.arithmetic_only)
        self.assertEqual(private_port, 50400)
        self.mcp.assert_called_once_with(app, public_host=PUBLIC_HOST)
        self.assertEqual(app.public_url, f"https://{PUBLIC_HOST}/mcp")
        self.start.assert_called_once()
        args, kwargs = self.start.call_args
        self.assertEqual(
            args[0],
            [
                "/fake/cloudflared",
                "tunnel",
                "--no-autoupdate",
                "--url",
                "http://127.0.0.1:50401",
            ],
        )
        self.assertEqual(
            kwargs["env"], {"HOME": str(kwargs["cwd"]), "PATH": os.defpath}
        )
        self.assertFalse(kwargs["cwd"].exists())
        self.clock.sleep.assert_called_once()
        self.process.terminate.assert_called_once()
        self.process.wait.assert_called_once()
        self.assertTrue(self.process.stdout.closed)
        self.assertEqual(self.closed, ["tunnel", 50401, 50400])
        app.relay.close.assert_called_once()

    def test_local_mode_never_starts_a_proxy(self):
        self.clock.sleep.side_effect = KeyboardInterrupt
        self.run_session(quick_tunnel=False, arithmetic_only=True)
        app, _ = self.console.call_args.args
        self.assertTrue(app.arithmetic_only)
        self.assertIsNone(app.public_url)
        self.mcp.assert_called_once_with(app, public_host=None)
        self.binary.assert_not_called()
        self.start.assert_not_called()
        self.https.assert_not_called()

    def test_dedicated_proxy_is_not_probed(self):
        self.clock.sleep.side_effect = KeyboardInterrupt
        self.run_session(quick_tunnel=False, public_url="https://relay.example/mcp")
        self.start.assert_not_called()
        self.https.assert_not_called()

    def test_listener_ready_before_anonymous_check_and_url_publication(self):
        def probe(*args, **kwargs):
            self.assertEqual(self.listening, [50400, 50401])
            self.assertIsNone(self.console.call_args.args[0].public_url)
            self.browser.assert_not_called()
            self.assertNotIn("#key=", self.output.getvalue())

        self.connection.request.side_effect = probe
        self.run_session(open=True)
        self.https.assert_called_once_with(PUBLIC_HOST, timeout=5)
        self.connection.request.assert_called_once_with("GET", "/mcp")
        self.challenge.getheader.assert_called_once_with("WWW-Authenticate", "")
        self.connection.close.assert_called_once()
        self.probe_clock.sleep.assert_not_called()
        self.browser.assert_called_once()
        self.assertEqual(
            self.console.call_args.args[0].public_url, f"https://{PUBLIC_HOST}/mcp"
        )

    def test_retry_transient_dns_and_timeout(self):
        self.connection.request.side_effect = [socket.gaierror(), TimeoutError(), None]
        self.run_session()
        self.assertEqual(self.https.call_args_list, [call(PUBLIC_HOST, timeout=5)] * 3)
        self.assertEqual(
            self.connection.request.call_args_list, [call("GET", "/mcp")] * 3
        )
        self.assertEqual(self.connection.close.call_count, 3)
        self.assertEqual(self.probe_clock.sleep.call_count, 2)

    def test_only_bearer_challenge_qualifies_and_never_follow_redirects(self):
        for status, auth in (
            (200, "Bearer"),
            (307, "Bearer"),
            (401, "Basic"),
            (401, ""),
            (401, "BearerXYZ"),
        ):
            with self.subTest(status=status, auth=auth):
                self.https.reset_mock()
                self.challenge.status = status
                self.challenge.getheader.return_value = auth
                self.assertFalse(tunnel._challenge(PUBLIC_HOST, 3))
                self.https.assert_called_once_with(PUBLIC_HOST, timeout=3)
                self.connection.request.assert_called_once_with("GET", "/mcp")
                self.connection.close.assert_called_once()

    def test_persistent_dns_failure_never_publishes_a_session(self):
        self.connection.request.side_effect = socket.gaierror("unresolvable")
        with self.assertRaisesRegex(SystemExit, "--public-url"):
            self.run_session(open=True)
        self.assertEqual(self.probe_clock.monotonic(), 35)
        self.assertGreater(self.https.call_count, 1)
        self.assertEqual(self.https.call_args.kwargs["timeout"], 1)
        self.assertEqual(self.connection.close.call_count, self.https.call_count)
        self.assertIsNone(self.console.call_args.args[0].public_url)
        self.browser.assert_not_called()
        self.assertNotIn("#key=", self.output.getvalue())
        self.assertNotIn("MCP listener", self.output.getvalue())
        self.assertEqual(self.closed, ["tunnel", 50401, 50400])
        self.process.wait.assert_called_once()
        self.console.call_args.args[0].relay.close.assert_called_once()
        self.assertFalse(self.start.call_args.kwargs["cwd"].exists())

    def test_child_exit_during_challenge_prevents_publication(self):
        def disconnected(*args):
            self.process.poll.return_value = 1

        self.connection.request.side_effect = disconnected
        with self.assertRaisesRegex(SystemExit, "--public-url"):
            self.run_session(open=True)
        self.browser.assert_not_called()
        self.assertIsNone(self.console.call_args.args[0].public_url)
        self.process.terminate.assert_not_called()
        self.assertTrue(self.process.stdout.closed)

    def test_proxy_exit_closes_the_whole_session(self):
        self.clock.sleep.side_effect = lambda _: setattr(
            self.process.poll, "return_value", 1
        )
        with self.assertRaisesRegex(SystemExit, "Session closed"):
            self.run_session()
        self.clock.sleep.assert_called_once()
        self.process.terminate.assert_not_called()
        self.assertTrue(self.process.stdout.closed)
        self.console.call_args.args[0].relay.close.assert_called_once()

    def test_listener_startup_failure_withdraws_proxy(self):
        self.mcp.side_effect = RuntimeError("listener startup failed")
        with self.assertRaisesRegex(RuntimeError, "listener startup failed"):
            self.run_session()
        self.process.terminate.assert_called_once()
        self.process.wait.assert_called_once()
        self.assertTrue(self.process.stdout.closed)
        self.console.call_args.args[0].relay.close.assert_called_once()

    def test_termination_unwinds_live_session(self):
        self.clock.sleep.side_effect = lambda _: connect.stop_session(
            signal.SIGTERM, None
        )
        with self.assertRaises(SystemExit) as stop:
            self.run_session()
        self.assertEqual(stop.exception.code, 0)
        self.process.terminate.assert_called_once()
        self.process.wait.assert_called_once()
        self.assertTrue(self.process.stdout.closed)
        self.console.call_args.args[0].relay.close.assert_called_once()
        self.assertFalse(self.start.call_args.kwargs["cwd"].exists())

    def test_unusable_addresses_are_not_published(self):
        self.process.stdout = io.BytesIO(
            b"https://sample.trycloudflare.com.example.org\n"
            b"https://relay.example\nhttp://sample.trycloudflare.com\n"
            b"https://-bad.trycloudflare.com\nhttps://bad-.trycloudflare.com\n"
            b"https://split\xc3\x89label.trycloudflare.com\n"
            + b"https://"
            + b"x" * 64
            + b".trycloudflare.com\n"
        )
        with self.assertRaisesRegex(SystemExit, "No temporary HTTPS address"):
            self.run_session()
        self.mcp.assert_not_called()
        self.process.terminate.assert_called_once()
        self.assertTrue(self.process.stdout.closed)

    def test_startup_timeout_reaps_stuck_child(self):
        self.process.wait.side_effect = [subprocess.TimeoutExpired("fake", 4), 0]
        with patch.object(tunnel.queue, "Queue") as mailbox:
            mailbox.return_value.get.side_effect = queue.Empty
            with self.assertRaisesRegex(SystemExit, "No temporary HTTPS address"):
                self.run_session()
        self.mcp.assert_not_called()
        self.process.terminate.assert_called_once()
        self.process.kill.assert_called_once()
        self.assertEqual(self.process.wait.call_args_list, [call(4), call()])
        self.assertTrue(self.process.stdout.closed)

    def test_missing_binary_leaves_no_child(self):
        self.binary.return_value = None
        with self.assertRaisesRegex(SystemExit, "Install"):
            self.run_session()
        self.start.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)
