"""Independent smoke test for a host using the official v1 MCP SDK."""

import asyncio
from pathlib import Path

from mcp import ClientSession, StdioServerParameters, stdio_client


async def main():
    demo = str(Path(__file__).with_name("example.py").resolve())
    gateway = StdioServerParameters(
        command="uv", args=[
            "run", "--no-project", "--with", "mcp==2.3.0",
            "--python", "3.13", "python", "-B", demo, "demo",
        ],
    )
    async with asyncio.timeout(30), stdio_client(gateway) as streams:
        async with ClientSession(*streams) as host:
            version = (await host.initialize()).protocolVersion
            assert version == "2025-11-25"
            assert [t.name for t in (await host.list_tools()).tools] == ["find_place"]
            result = await host.call_tool("find_place", {"district": "Riverside"})
            assert not result.isError
            assert result.structuredContent == {"place": "Greenway Park", "mcpVersion": "2026-07-28"}
            print(version, "-> ACP ->", result.structuredContent)


if __name__ == "__main__":
    asyncio.run(main())
