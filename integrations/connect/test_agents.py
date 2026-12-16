"""Check personal route files and named MCP clients on loopback only."""

import json
import os
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

try:
    import httpx2
    from mcp import Client, StdioServerParameters
    from mcp.client.streamable_http import streamable_http_client
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("ACP Connect requires mcp==2.3.0") from None

sys.path.insert(0, str(Path(__file__).resolve().parent))
import connect
from backend import Backend, agent_map
from bridge import _profile, make_app
from pilot import call, exchange, listener
from relay import RelayError


class AgentFileTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.file = self.directory / "agents.json"

    def test_file_limits_and_redacted_errors(self):
        valid = b'{"home":["general"],"developer":["coding"]}'
        self.file.write_bytes(valid)
        self.assertEqual(connect.load_agents(self.file), json.loads(valid))
        for data in (
            b'{"home":["a"],"home":["b"],"dev":["c"]}',
            rb'{"home":["a"],"hom\u0065":["b"],"dev":["c"]}',
            b'{"home":["a"],"dev":{"token":"private-value"}}',
            b'{"home":["a"],"dev":["b"],"token":["private-value"]}',
            b"null",
            b"\xff",
            b"[" * 5000,
            valid + b" " * 65536,
        ):
            self.file.write_bytes(data)
            with self.subTest(size=len(data)), self.assertRaises(SystemExit) as exc:
                connect.load_agents(self.file)
            self.assertNotIn("private-value", str(exc.exception))
            self.assertNotIn(str(self.directory), str(exc.exception))
        fifo = self.directory / "pipe"
        os.mkfifo(fifo)
        for path in (fifo, self.directory, self.directory / "missing"):
            with self.assertRaises(SystemExit):
                connect.load_agents(path)

    def test_invalid_labels_and_structures(self):
        for value in (
            None,
            [],
            {},
            {"one": ["a"]},
            {f"a{i}": [f"d{i}"] for i in range(9)},
            {"one": ["a", "a"], "two": ["b"]},
            {"one": ["a"], "two": ["a"]},
        ):
            with self.subTest(value=value), self.assertRaises(RelayError):
                agent_map(value)
        for domains in (
            [],
            "a",
            {"name": "coding"},
            ["a", 1],
            [None],
            [[]],
            [f"d{i}" for i in range(33)],
        ):
            with self.subTest(domains=domains), self.assertRaises(RelayError):
                agent_map({"one": ["a"], "two": domains})
        for label in (
            "",
            "A",
            "홈",
            "a" * 33,
            "0lab",
            "../outside",
            "a/b",
            "x\n",
            "a\x00",
            "owner",
            "token",
            "credentials",
            "webhook",
            "api_key",
            "config",
            "bearer-token",
            "command",
            "url",
            "https://example.org",
        ):
            for value in ({label: ["a"], "b": ["b"]}, {"a": [label], "b": ["b"]}):
                with self.subTest(value=value), self.assertRaises(RelayError):
                    agent_map(value)
        many = {f"a{i}": [f"d{i}_{j}" for j in range(32)] for i in range(8)}
        self.assertEqual(agent_map(many), many)

    def test_demo_rejects_routes_before_file_access_or_listeners(self):
        with (
            patch.object(connect, "load_agents") as read,
            patch.object(connect, "serve") as serve,
            self.assertRaisesRegex(SystemExit, "--agents"),
        ):
            connect.run(SimpleNamespace(demo=True, agents=self.file))
        read.assert_not_called()
        serve.assert_not_called()
        with self.assertRaises(RelayError):
            Backend(demo=True, agents={"one": ["a"], "two": ["b"]})

    def test_custom_profiles_are_independent_and_hooks_are_restricted(self):
        agents = {"grok": ["research"], "codex": ["coding"], "assistant": ["writing"]}
        app = self.enterContext(closing(Backend(agents=agents)))
        app.profiles(self.directory, "http://127.0.0.1:55123")
        agents["codex"].append("research")
        state = app.state()
        self.assertEqual([a["name"] for a in state["agents"]], list(agents))
        self.assertEqual(
            [a["webhook_supported"] for a in state["agents"]], [True, False, False]
        )
        self.assertEqual(len(set(app.tokens.values())), 3)
        for name in agents:
            setup = app.setup(name)
            profile = Path(setup["args"][-1])
            self.assertEqual(profile.parent, self.directory)
            self.assertEqual(_profile(profile), (55123, app.tokens[name]))
            self.assertEqual(setup["token"], "")
            self.assertNotIn(app.tokens[name], json.dumps(state))
        self.assertIn("Grok Bot", app.setup("grok")["instructions"])
        self.assertIn("codex", app.setup("codex")["instructions"])
        self.assertNotIn("webhook", app.setup("codex")["instructions"])
        state["agents"][1]["domains"].clear()
        self.assertEqual(app.state()["agents"][1]["domains"], ["coding"])
        for actor in ("assistant", "codex", "owner", "orca"):
            with self.assertRaises(RelayError):
                app.set_hook(actor, "", "")
        self.assertTrue(app.set_hook("grok", "", "")["ok"])
        with self.assertRaises(RelayError):
            app.setup("orca")
        with self.assertRaises(RelayError):
            app.invoke(
                "codex",
                "delegate",
                {"domain": "coding", "question": "17 + 25", "request_id": "self"},
            )


class NamedClientTests(unittest.IsolatedAsyncioTestCase):
    async def test_http_and_stdio_use_the_configured_identities(self):
        agents = {
            "home-agent": ["planning"],
            "dev_2": ["code-review_2"],
            "guide": ["places"],
        }
        app = self.enterContext(closing(Backend(agents=agents)))
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        async with (
            listener(lambda p: connect.console(app, p)) as base,
            listener(lambda _: make_app(app)) as remote,
        ):
            app.profiles(folder, base)
            setup = app.setup("dev_2")
            params = StdioServerParameters(command=setup["command"], args=setup["args"])
            async with (
                httpx2.AsyncClient(
                    base_url=base,
                    trust_env=False,
                    headers={"Authorization": "Bearer " + app.owner, "Origin": base},
                ) as admin,
                httpx2.AsyncClient(
                    trust_env=False,
                    headers={"Authorization": "Bearer " + app.tokens["home-agent"]},
                ) as auth,
                Client(
                    streamable_http_client(remote + "/mcp", http_client=auth)
                ) as home,
                Client(params) as dev,
            ):
                routes = await call(home, "routes")
                self.assertEqual(routes["actor"], "home-agent")
                self.assertEqual(
                    routes["routes"],
                    [
                        {"domain": "code-review_2", "recipient": "dev_2"},
                        {"domain": "places", "recipient": "guide"},
                    ],
                )
                self.assertEqual((await call(dev, "routes"))["actor"], "dev_2")
                job = await exchange(admin, home, dev, "code-review_2")
                with self.assertRaises(RelayError):
                    app.invoke("guide", "result", {"job_id": job})
                await exchange(admin, dev, home, "planning")


if __name__ == "__main__":
    unittest.main()
