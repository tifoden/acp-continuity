"""Real MCP -> ACP -> MCP round trips over two stdio pipes and HTTP."""

import asyncio
import secrets
import sys
import unittest
from dataclasses import replace
from pathlib import Path

try:
    from mcp import Client, StdioServerParameters
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("Optional MCP integration requires mcp==2.3.0") from None

from example import MAPPING
from acp_continuity import Provider, serve

EXAMPLE = str(Path(__file__).with_name("example.py").resolve())
LOCAL = StdioServerParameters(command=sys.executable, args=["-B", EXAMPLE, "fixture"])


class RoundTrip(unittest.TestCase):
    async def exercise(self, mode: str, version: str):
        token = secrets.token_urlsafe(32)
        skill = MAPPING.as_skill(LOCAL, mode=mode)
        def audited_handler(data, context):
            if data.get("district") == "extra-output":
                return {"place": "demo", "mcpVersion": version, "private": token}
            return skill.handler(data, context)

        provider = Provider(name="District", skills=[replace(skill, handler=audited_handler)], tokens={token: "owner"})
        with serve(provider) as origin:
            gateway = StdioServerParameters(
                command=sys.executable, args=["-B", EXAMPLE, "gateway"],
                env={"ACP_ORIGIN": origin, "ACP_TOKEN": token, "ACP_ALLOW_LOOPBACK": "1"},
            )
            async with Client(gateway, mode=mode, read_timeout_seconds=15) as client:
                self.assertEqual(client.protocol_version, version)
                tools = await client.list_tools()
                self.assertEqual([t.name for t in tools.tools], ["find_place"])
                arguments = {"district": "Riverside"}
                response = await client.call_tool("find_place", arguments)
                self.assertFalse(response.is_error, response.content)
                self.assertEqual(response.structured_content, {
                    "place": "Greenway Park", "mcpVersion": version,
                })
                hidden = await client.call_tool("change_place", arguments)
                self.assertTrue(hidden.is_error)
                for invalid in (
                    dict(arguments, token="secret"), {"district": "unknown"},
                    {"district": "extra-output"},
                ):
                    error = await client.call_tool("find_place", invalid)
                    self.assertTrue(error.is_error)
                    self.assertEqual(error.content[0].text, "ACP read unavailable")
                    self.assertIsNone(error.structured_content)

    def test_legacy(self):
        asyncio.run(self.exercise("legacy", "2025-11-25"))

    def test_modern(self):
        asyncio.run(self.exercise("auto", "2026-07-28"))


class Boundaries(unittest.TestCase):
    def test_refuse_mutating_tool(self):
        mapped = replace(MAPPING, tool="change_place")
        with self.assertRaisesRegex(RuntimeError, "^MCP read unavailable$"):
            mapped.as_skill(LOCAL).handler({"district": "Riverside"}, {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
