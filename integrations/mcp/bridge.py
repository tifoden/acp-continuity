"""Explicit, read-only, one-to-one bindings between MCP tools and ACP skills."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Literal

from mcp import Client, StdioServerParameters, stdio_server, types
from mcp.server import Server
from pydantic import BaseModel

from acp_continuity import Policy, Router, Skill


def _checked(model: type[BaseModel], data: object) -> dict:
    """Use only the operator's local schema at both trust boundaries."""
    record = model.model_validate(data, strict=True, extra="forbid")
    return record.model_dump(mode="json", by_alias=True, exclude_unset=True)


@dataclass(frozen=True)
class ReadMapping:
    """One reviewed mapping. Tool names, process and schemas come from the operator."""

    tool: str
    capability: str
    description: str
    arguments: type[BaseModel]
    output: type[BaseModel]
    locale: str = "en"

    def as_skill(
        self, command: StdioServerParameters, *, mode: Literal["auto", "legacy"] = "auto"
    ) -> Skill:
        """Expose a trusted local MCP tool to an ACP provider."""

        async def invoke(data: dict) -> dict:
            async with asyncio.timeout(10), Client(command, mode=mode) as client:
                if client.protocol_version not in {"2025-11-25", "2026-07-28"}:
                    raise ValueError
                listed = await client.list_tools()
                candidates = [tool for tool in listed.tools if tool.name == self.tool]
                if listed.next_cursor is not None or len(candidates) != 1:
                    raise ValueError
                hints = candidates[0].annotations
                if not hints or hints.read_only_hint is not True or hints.destructive_hint:
                    raise ValueError
                # One call only. Do not resolve input_required or accept callbacks.
                result = await client.session.call_tool(self.tool, data)
                if not isinstance(result, types.CallToolResult) or result.is_error:
                    raise ValueError
                return _checked(self.output, result.structured_content)

        def handle(data: dict, context: dict) -> dict:
            # The ACP context argument never crosses the MCP subprocess boundary.
            try:
                return asyncio.run(invoke(_checked(self.arguments, data)))
            except Exception:
                raise RuntimeError("MCP read unavailable") from None

        return Skill(
            id=self.capability, description=self.description, locales=(self.locale,),
            handler=handle, required_context=(), effect="read",
            price_micros=0, retention_s=0, eta_ms=1500,
        )

    def serve_mcp(self, router: Router) -> None:
        """Expose one ACP capability to a local MCP host over stdio."""
        definition = types.Tool(
            name=self.tool,
            description=self.description,
            inputSchema=self.arguments.model_json_schema(),
            outputSchema=self.output.model_json_schema(mode="serialization"),
            annotations=types.ToolAnnotations(readOnlyHint=True, destructiveHint=False),
        )

        async def list_tools(ctx, params) -> types.ListToolsResult:
            return types.ListToolsResult(tools=[definition])

        async def call_tool(ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
            try:
                if params.name != self.tool or any(x is not None for x in (
                    params.task, params.request_state, params.input_responses,
                )):
                    raise ValueError
                arguments = _checked(self.arguments, params.arguments or {})
                result = await asyncio.to_thread(
                    router.delegate, self.capability, arguments,
                    memory={}, policy=Policy(locale=self.locale),
                )
                data = _checked(self.output, result.output)
            except Exception:
                # No raw upstream messages, credentials, or partial results.
                return types.CallToolResult(
                    isError=True, content=[types.TextContent(text="ACP read unavailable")]
                )
            return types.CallToolResult(
                structuredContent=data,
                content=[types.TextContent(text=json.dumps(data, ensure_ascii=False))],
            )

        async def run() -> None:
            server = Server(
                "acp-continuity", on_list_tools=list_tools, on_call_tool=call_tool,
                get_tool_input_schema=lambda name: definition.input_schema if name == self.tool else None,
            )
            async with stdio_server() as (reader, writer):
                await server.run(reader, writer, server.create_initialization_options())

        asyncio.run(run())
