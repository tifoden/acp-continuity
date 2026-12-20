"""Standalone MCP stdio example. No ACP imports."""

from mcp import types
from mcp.server import MCPServer

server = MCPServer("Catalog")


@server.tool(annotations=types.ToolAnnotations(readOnlyHint=True))
def stock(item: str) -> str:
    """Look up a public inventory count."""
    return {"pencils": "24 available", "pens": "12 available"}.get(item, "Unknown item")


if __name__ == "__main__":
    server.run(transport="stdio")
