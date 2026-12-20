# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["fastmcp==4.2.10", "mcp==2.3.0", "mcp-types==2.3.0"]
# ///
"""No account. Local MCP process and a disposable inventory read."""
import asyncio
import json
import tempfile
from pathlib import Path

from fastmcp import Client
from fastmcp.client.transports import StdioTransport


async def run():
    folder = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory() as tmp:
        settings = Path(tmp) / "servers.json"
        grants = Path(tmp) / "grants.json"
        settings.write_text(json.dumps({"mcpServers": {"inventory": {
            "command": "node", "args": [str(folder.parents[2] / "sdk/typescript/cli/catalog.mjs")]
        }}}))
        proc = await asyncio.create_subprocess_exec(
            "node", "--input-type=module", "-e",
            """import {scan,snapshot,connect,grant,save} from './core.mjs';
            const row=snapshot(scan([process.argv[1]])[0]);
            const p=await connect(row);
            save(process.argv[2],[grant(row,p.tools.find(t=>t.name==='stock'))]);
            await p.client.close()""", str(settings), str(grants), cwd=folder,
        )
        assert await proc.wait() == 0
        for mode in ["legacy", "auto"]:
            transport = StdioTransport(command="node", args=[str(folder / "router.mjs"), "serve", "--config", str(grants)])
            async with Client(transport, mode=mode, timeout=15, init_timeout=15) as client:
                (tool,) = await client.list_tools()
                assert tool.name.startswith("acp_stock_")
                result = await client.call_tool(tool.name, {"item": "pencils"})
                assert result.content[0].text == "24 available"
                invalid = await client.call_tool(tool.name, {"item": "pencils", "private": "extra"}, raise_on_error=False)
                assert invalid.is_error
                print(mode, client.protocol_version, "PASS single result, extra argument denied")


if __name__ == "__main__":
    asyncio.run(run())
