"""End-to-end tests using the official MCP client over actual process pipes."""

import asyncio
import json
import secrets
import sys
import unittest
from contextlib import ExitStack
from pathlib import Path

try:
    from mcp import Client, StdioServerParameters
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("Optional MCP integration requires mcp==2.3.0") from None

sys.path.insert(0, str(Path(__file__).resolve().parent))
from server import Directory, Provider, answer_skill, serve

HERE = Path(__file__).resolve().parent


class ConsultTests(unittest.TestCase):
    def test_host(self):
        for mode in ("legacy", "auto"):
            with self.subTest(mode=mode):
                asyncio.run(self.run_host(mode))

    async def run_host(self, mode):
        demo = StdioServerParameters(
            command=sys.executable, args=["-B", str(HERE / "server.py"), "--demo"]
        )
        async with Client(demo, mode=mode, read_timeout_seconds=15) as client:
            tools = (await client.list_tools()).tools
            self.assertEqual([t.name for t in tools], ["ask_specialist"])
            self.assertEqual(
                tools[0].input_schema["properties"]["domain"]["enum"],
                ["coding", "places"],
            )
            self.assertTrue(tools[0].annotations.read_only_hint)
            for domain, provider in (("places", "map"), ("coding", "dev")):
                result = await client.call_tool(
                    "ask_specialist", {"domain": domain, "question": "sample"}
                )
                self.assertFalse(result.is_error, result.content)
                self.assertEqual(result.structured_content["provider"], provider)
                self.assertEqual(result.structured_content["domain"], domain)
                self.assertEqual(
                    set(result.structured_content),
                    {"domain", "provider", "text", "sources"},
                )
                self.assertNotIn("127.0.0.1", result.content[0].text)
            valid = {"domain": "places", "question": "sample"}
            for invalid in (
                dict(valid, domain="https://example.org"),
                dict(valid, question="  "),
                dict(valid, memory="secret"),
                dict(valid, origin="https://example.org"),
            ):
                error = await client.call_tool("ask_specialist", invalid)
                self.assertTrue(error.is_error)
                self.assertIsNone(error.structured_content)
                self.assertEqual(
                    error.content[0].text, "Invalid request or answer unavailable."
                )

    def test_config(self):
        config = json.loads((HERE / "peers.example.json").read_text())
        env = {
            "ACP_CONSULT_TOKEN_" + p["alias"].upper(): secrets.token_urlsafe(32)
            for p in config["peers"]
        }
        self.assertEqual(set(Directory(config, env).pools), {"places", "coding"})
        with self.assertRaises(KeyError):
            Directory(config, {})
        with self.assertRaises(ValueError):
            Directory(config, dict.fromkeys(env, secrets.token_urlsafe(32)))
        for extra in (
            {"origin": "http://127.0.0.1:8888"},
            {"token": "inline"},
            {"alias": "map"},
            {"alias": "../oops"},
            {"tokenEnv": "PATH"},
        ):
            bad = [config["peers"][0], dict(config["peers"][1], **extra)]
            with self.assertRaises(ValueError):
                Directory(dict(config, peers=bad), env)

    def test_no_context_no_paid_no_retention_no_credential_echo(self):
        with ExitStack() as stack:
            rows, env, received = [], {}, []
            for name, terms in [
                ("paid", {"price_micros": 1}),
                ("stored", {"retention_s": 1}),
                ("needs", {"required_context": ("brief",)}),
                ("valid", {"eta_ms": 2000}),
            ]:
                token = secrets.token_urlsafe(32)

                def reply(question, context, peer=name, auth=token):
                    received.append((peer, question, context))
                    return {"text": auth if question == "echo" else "ok", "sources": []}

                provider = Provider(
                    name, [answer_skill(reply, **terms)], {token: "owner"}
                )
                rows.append(
                    {
                        "domain": "test",
                        "alias": name,
                        "origin": stack.enter_context(serve(provider)),
                    }
                )
                env["ACP_CONSULT_TOKEN_" + name.upper()] = token
            directory = Directory(
                {"locale": "en", "peers": rows}, env, allow_loopback=True
            )
            self.assertEqual(
                directory.consult({"domain": "test", "question": "hello"})["provider"],
                "valid",
            )
            self.assertEqual(received, [("valid", "hello", {})])
            with self.assertRaises(ValueError):
                directory.consult({"domain": "test", "question": "echo"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
