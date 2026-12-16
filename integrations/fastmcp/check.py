# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["fastmcp==4.2.10", "mcp==2.3.0", "mcp-types==2.3.0"]
# ///
"""Project-run FastMCP client check against the unmodified stdio consult bridge."""

from __future__ import annotations

import asyncio
import json
import secrets
import sys
import tempfile
from contextlib import ExitStack
from importlib.metadata import version
from pathlib import Path

from fastmcp import Client
from fastmcp.client.transports import StdioTransport

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / "integrations/consult/server.py"
TOOL = "ask_specialist"
QUESTION = "Where can I walk in Riverside? 🌳"

# Only the provider fixtures use the checkout. The client uses FastMCP over stdio.
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "src"))
from acp_continuity import Provider, serve
from acp_continuity.answer import ANSWER, answer_skill
from acp_continuity.wire import unpack


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


class Fixture(Provider):
    """Record application payloads for this synthetic test. Never log credentials."""

    def __init__(self, alias, token, **terms):
        self.payloads = []
        self.calls = []

        def answer(question, context):
            self.calls.append((question, context))
            return {"text": "Try Greenway Park.", "sources": []}

        super().__init__(alias, [answer_skill(answer, **terms)], {token: "demo"})

    def dispatch(self, authorization, request):
        _, data = unpack(request)
        self.payloads.append(data)
        return super().dispatch(authorization, request)


async def reject(client, arguments, expected):
    result = await client.call_tool(TOOL, arguments, raise_on_error=False)
    check(result.is_error and result.structured_content is None, "expected tool error")
    check(
        len(result.content) == 1 and result.content[0].text == expected,
        "unexpected error detail",
    )


async def exercise(mode, expected_version):
    with ExitStack() as stack:
        folder = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        config = folder / "peers.json"
        rows, credentials, peers = [], {}, {}
        for alias, domain, terms in [
            ("guide", "places", {"eta_ms": 800}),
            ("map", "places", {"eta_ms": 200}),
            ("premium", "research", {"price_micros": 1}),
        ]:
            token = secrets.token_urlsafe(32)
            peers[alias] = Fixture(alias, token, **terms)
            origin = stack.enter_context(serve(peers[alias]))
            rows.append({"alias": alias, "domain": domain, "origin": origin})
            credentials["ACP_CONSULT_TOKEN_" + alias.upper()] = token

        config.write_text(json.dumps({"locale": "en", "peers": rows}), encoding="utf-8")
        transport = StdioTransport(
            command=sys.executable,
            args=["-B", str(BRIDGE), "--config", str(config), "--allow-loopback"],
            env=credentials,
        )
        async with Client(transport, mode=mode, timeout=15, init_timeout=15) as client:
            negotiated = client.protocol_version
            check(
                negotiated == expected_version, f"unexpected MCP version {negotiated}"
            )
            tools = await client.list_tools()
            check([tool.name for tool in tools] == [TOOL], "unexpected tool list")
            tool = tools[0]
            schema = tool.input_schema
            check(
                set(schema["properties"]) == {"domain", "question"}
                and schema["additionalProperties"] is False
                and schema["properties"]["domain"]["enum"] == ["places", "research"]
                and tool.annotations.read_only_hint is True,
                "unexpected tool contract",
            )

            args = {"domain": "places", "question": QUESTION}
            for invalid in (dict(args, domain="unknown"), dict(args, memory="extra")):
                await reject(client, invalid, "Invalid request or answer unavailable.")
            check(not any(p.payloads for p in peers.values()), "invalid request routed")

            await reject(
                client,
                {"domain": "research", "question": "Find a source."},
                "No eligible specialist. The question was not sent.",
            )
            check(
                not peers["guide"].payloads and not peers["map"].payloads, "wrong pool"
            )
            result = await client.call_tool(TOOL, args)
            expected = {
                "domain": "places",
                "provider": "map",
                "text": "Try Greenway Park.",
                "sources": [],
            }
            check(
                not result.is_error
                and result.structured_content == expected
                and len(result.content) == 1
                and json.loads(result.content[0].text) == expected,
                "unexpected structured answer or text fallback",
            )

        proposal = {
            "op": "propose",
            "skill": ANSWER,
            "locale": "en",
            "effect": "read",
            "maxPriceMicros": 0,
            "maxRetentionSeconds": 0,
            "maxEtaMs": 30000,
        }
        for name in ("guide", "premium"):
            check(
                peers[name].payloads == [proposal], f"unexpected disclosure to {name}"
            )
            check(not peers[name].calls, f"unexpected execution by {name}")
        winner = peers["map"]
        check(
            len(winner.payloads) == 2
            and winner.payloads[0] == proposal
            and winner.payloads[1]["op"] == "accept"
            and winner.calls == [(QUESTION, {})],
            "expected one execution with an empty context",
        )
        print(
            f"PASS  {mode} MCP {negotiated} • places → map • 3 refusals"
            " • handler calls guide/map/premium = 0/1/0"
        )


async def main():
    print(f"FastMCP {version('fastmcp')} • mcp {version('mcp')} • stdio")
    for mode, negotiated in (("auto", "2026-07-28"), ("legacy", "2025-11-25")):
        async with asyncio.timeout(45):
            await exercise(mode, negotiated)


if __name__ == "__main__":
    asyncio.run(main())
