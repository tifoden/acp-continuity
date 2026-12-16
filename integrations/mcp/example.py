"""Run as a stdio gateway or a deterministic local MCP fixture."""

import os
import secrets
import sys
from pathlib import Path
from typing import Literal

from mcp import StdioServerParameters, types
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field

# Let the example run from a source checkout, including in a stdio child.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

from acp_continuity import Peer, Provider, Router, serve
from bridge import ReadMapping


class Search(BaseModel):
    model_config = ConfigDict(extra="forbid")
    district: str = Field(min_length=1, max_length=40)


class Match(BaseModel):
    model_config = ConfigDict(extra="forbid")
    place: str = Field(min_length=1, max_length=80)
    # Test evidence of the protocol actually negotiated at the inner endpoint.
    mcpVersion: Literal["2025-11-25", "2026-07-28"]


MAPPING = ReadMapping(
    tool="find_place",
    capability="org.example.district.v1",
    description="Return a sample place for a district.",
    arguments=Search, output=Match, locale="en-US",
)


def fixture() -> None:
    server = MCPServer("district-fixture", log_level="ERROR")

    @server.tool(annotations=types.ToolAnnotations(readOnlyHint=True, destructiveHint=False))
    def find_place(district: str, ctx: Context) -> Match:
        """Select a place from a local fixed dataset."""
        if "ACP_TOKEN" in os.environ:
            raise ToolError("Unexpected credentials")
        if district != "Riverside":
            raise ToolError("internal-fixture-error")
        return Match(place="Greenway Park", mcpVersion=ctx.protocol_version)

    @server.tool(annotations=types.ToolAnnotations(readOnlyHint=False))
    def change_place(district: str, ctx: Context) -> Match:
        """Deliberately absent from the bridge."""
        return Match(place="unreachable", mcpVersion=ctx.protocol_version)

    server.run(transport="stdio")


if __name__ == "__main__":
    if sys.argv[1:] == ["fixture"]:
        fixture()
    elif sys.argv[1:] == ["demo"]:
        token = secrets.token_urlsafe(32)
        local = StdioServerParameters(
            command=sys.executable, args=["-B", str(Path(__file__).resolve()), "fixture"],
        )
        provider = Provider(
            name="District", skills=[MAPPING.as_skill(local)],
            tokens={token: "owner"},
        )
        with serve(provider) as origin:
            MAPPING.serve_mcp(Router([Peer(origin, token)], allow_loopback=True))
    elif sys.argv[1:] == ["gateway"]:
        router = Router(
            [Peer(os.environ["ACP_ORIGIN"], os.environ["ACP_TOKEN"])],
            allow_loopback=os.getenv("ACP_ALLOW_LOOPBACK") == "1",
        )
        MAPPING.serve_mcp(router)
    else:
        raise SystemExit("Choose demo, gateway or fixture")
