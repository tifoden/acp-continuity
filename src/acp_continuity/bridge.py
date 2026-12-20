"""Bridge MCP or A2A reads, approved actions and resumable Tasks."""

import argparse
import asyncio
import json
import os
import re
import secrets
import sys
import threading
import time
from contextlib import AsyncExitStack, asynccontextmanager
from urllib.parse import urlsplit

from . import OutcomeUnknown, Peer, Policy, Provider, Router, serve
from . import wire as w
from .adapt import _post
from .answer import ANSWER, answer_skill, ask
from .transport import verify_origin


def _endpoint(endpoint, token):
    url = urlsplit(endpoint)
    origin = f"{url.scheme}://{url.netloc}"
    verify_origin(origin, allow_loopback=True)
    path = url.path.rstrip("/")
    if path.endswith("/message:send"):
        path = path.removesuffix("/message:send")
    w.check(
        endpoint == origin + url.path and re.fullmatch(r"(/[a-zA-Z0-9_.~-]+)*", path)
    )
    w.check(not {".", ".."}.intersection(path.split("/")))
    if token is not None:
        w.check(len(token) <= 4096 and w.TOKEN.fullmatch(token))

    return origin, path


def a2a_reader(endpoint, *, token=None, diagnostic=None):
    """A2A 1.0 HTTP+JSON direct messages to a pinned interface."""
    origin, path = _endpoint(endpoint, token)

    def invoke(question):
        if token and token in question:
            raise ValueError("Credential in input")
        payload = {
            "message": {
                "role": "ROLE_USER",
                "messageId": w.uid(),
                "parts": [{"text": question}],
            }
        }
        reply = _post(
            origin,
            path + "/message:send",
            w.encode(payload),
            token,
            a2a=True,
            diagnostic=diagnostic,
        )
        if "task" in reply:
            if diagnostic:
                diagnostic(
                    "A2A returned a Task. Use an agent that returns a direct text message."
                )
            raise ValueError("Expected a direct message, received a Task")
        if not isinstance(reply.get("message"), dict):
            if diagnostic:
                diagnostic(
                    "Expected a SendMessageResponse with a message field. Check the A2A binding."
                )
            raise TypeError("Missing message")
        msg = reply["message"]
        parts = msg["parts"]
        w.check(
            msg["role"] == "ROLE_AGENT"
            and isinstance(msg["messageId"], str)
            and msg["messageId"]
            and len(parts) == 1
            and isinstance(parts[0]["text"], str)
            and not {"data", "raw", "url"}.intersection(parts[0])
        )
        text = parts[0]["text"]
        w.check(not token or token not in text)
        return text

    return invoke


@asynccontextmanager
async def _connection(command, token, legacy, tasks=False):
    from mcp import Client, StdioServerParameters

    async with AsyncExitStack() as stack:
        if isinstance(command, str):
            import httpx2
            from mcp.client.streamable_http import streamable_http_client

            async def pin(request):
                w.check(str(request.url) == command)

            http = await stack.enter_async_context(
                httpx2.AsyncClient(
                    trust_env=False,
                    headers={"Authorization": "Bearer " + token} if token else {},
                    event_hooks={"request": [pin]},
                    timeout=15,
                )
            )
            server = streamable_http_client(command, http_client=http)
        else:
            server = StdioServerParameters(command=command[0], args=list(command[1:]))
        if tasks:
            from mcp.client.stdio import stdio_client

            from .actions import TaskSession

            transport = server if isinstance(command, str) else stdio_client(server)
            streams = await stack.enter_async_context(transport)
            session = TaskSession(streams[0], streams[1])
            await session.initialize()
            yield session
            return
        client = await stack.enter_async_context(
            Client(server, mode="legacy" if legacy else "auto")
        )
        yield client


def mcp_reader(
    command,
    tool,
    *,
    argument=None,
    field=None,
    token=None,
    diagnostic=None,
    legacy=False,
):
    """One MCP stdio tool, one string input, one text output."""
    from mcp import types

    w.check(command and tool)
    if isinstance(command, str):
        _endpoint(command, token)
    else:
        w.check(token is None)

    async def run(question, stage):
        async with asyncio.timeout(20), AsyncExitStack() as stack:
            w.check(not token or token not in question)
            client = await stack.enter_async_context(
                _connection(command, token, legacy)
            )
            stage[0] = (
                "MCP discovery failed. Check --mcp and the server's tool list. No tool call sent."
            )
            matches = []
            cursor = None
            for _ in range(16):
                page = await client.list_tools(cursor=cursor)
                matches.extend(t for t in page.tools if t.name == tool)
                cursor = page.next_cursor
                if cursor is None:
                    break
            if cursor is not None or len(matches) != 1:
                raise ValueError("Expected one matching tool")
            selected = matches[0]
            hints = selected.annotations
            stage[0] = "Tool declares write or destructive access. No tool call sent."
            if hints and (
                hints.read_only_hint is False or hints.destructive_hint is True
            ):
                raise ValueError("Tool conflicts with read-only grant")
            stage[0] = (
                "Choose a string input with --argument. Other inputs must be optional. No tool call sent."
            )
            schema = selected.input_schema
            props = schema.get("properties", {})
            key = argument or (next(iter(props)) if len(props) == 1 else None)
            if (
                not key
                or props.get(key, {}).get("type") != "string"
                or set(schema.get("required", [])) - {key}
            ):
                raise ValueError("Select one string argument with --argument")
            stage[0] = "MCP call attempted. Check upstream status before retrying."
            result = await client.session.call_tool(tool, {key: question})
            if not isinstance(result, types.CallToolResult) or result.is_error:
                raise ValueError("MCP tool did not return a result")
            stage[0] = (
                "MCP replied. Select a text result with --field or return one text block."
            )
            if field:
                return result.structured_content[field]
            if result.structured_content is not None:
                values = list(result.structured_content.values())
                if len(values) != 1 or not isinstance(values[0], str):
                    raise ValueError("Select one text field with --field")
                return values[0]
            if len(result.content) != 1 or not isinstance(
                result.content[0], types.TextContent
            ):
                raise ValueError("Expected one text block")
            return result.content[0].text

    def invoke(question):
        stage = [
            "MCP startup failed. Check the endpoint or use the server's own Python environment. No tool call sent."
        ]
        try:
            text = asyncio.run(run(question, stage))
            w.check(isinstance(text, str) and (not token or token not in text))
            return text
        except Exception:
            if diagnostic:
                diagnostic(stage[0])
            raise

    return invoke


def read_provider(
    reader, *, access_token, retention_s, name="Specialist", price_micros=0
):
    """Expose a locally reviewed synchronous reader under the shared answer contract."""

    def answer(question, context):
        w.check(access_token not in question)
        text = reader(question)
        w.check(isinstance(text, str) and access_token not in text)
        return {"text": text, "sources": []}

    skill = answer_skill(
        answer, retention_s=retention_s, price_micros=price_micros, eta_ms=20000
    )
    return Provider(
        name, [skill], {access_token: "reader"}, grants={"reader": [ANSWER]}
    )


def main():
    p = argparse.ArgumentParser(
        prog="acp-bridge", description=__doc__, allow_abbrev=False
    )
    upstream = p.add_mutually_exclusive_group(required=True)
    upstream.add_argument(
        "--mcp", metavar="TOOL", help="stdio tool name. Append -- COMMAND ARG..."
    )
    upstream.add_argument("--a2a", metavar="URL", help="HTTP+JSON interface base URL")
    upstream.add_argument(
        "--ask", metavar="ORIGIN", help="query an existing ACP bridge"
    )
    p.add_argument(
        "--mcp-url", help="Streamable HTTP endpoint instead of a stdio command"
    )
    p.add_argument(
        "--legacy",
        action="store_true",
        help="Use the MCP initialization handshake for older servers",
    )
    p.add_argument("--argument", help="MCP input property")
    p.add_argument("--field", help="MCP structured text output property")
    p.add_argument("--check", metavar="QUESTION", help="one real read and exit")
    p.add_argument(
        "--port", type=int, default=0, help="serve on loopback instead of --check"
    )
    p.add_argument(
        "--read-only",
        action="store_true",
        help="confirm the upstream is restricted to reads",
    )
    p.add_argument(
        "--retention",
        type=int,
        required=True,
        help="reviewed retention in seconds or caller limit",
    )
    p.add_argument(
        "--price", type=int, default=0, help="price in micros or caller limit"
    )
    p.add_argument(
        "--action",
        choices=["reservation", "payment", "message"],
        help="Review and run one write using --input and --id",
    )
    p.add_argument(
        "--input", metavar="FILE", help="Exact JSON arguments for an action or Task"
    )
    p.add_argument("--id", help="Stable local operation ID for replay protection")
    p.add_argument("--task", action="store_true", help="Request an asynchronous Task")
    p.add_argument(
        "--resume",
        action="store_true",
        help="Poll a previously approved Task without resubmission",
    )
    p.add_argument(
        "--wait", type=int, default=15, help="Task polling budget in seconds (0–60)"
    )
    p.add_argument("command", nargs=argparse.REMAINDER)
    a = p.parse_args()
    if a.command[:1] == ["--"]:
        a.command.pop(0)
    if (
        bool(a.mcp) != bool(a.command or a.mcp_url)
        or (a.command and a.mcp_url)
        or (not a.mcp and (a.argument or a.field or a.legacy))
    ):
        p.error("Use --mcp TOOL with either --mcp-url URL or a final -- COMMAND ARG...")
    if a.action or a.task or a.resume or a.input or a.id or a.wait != 15:
        from .actions import run_cli

        return run_cli(a, p)
    if not a.ask and not a.read_only:
        p.error("Review the upstream permissions first, then pass --read-only")
    if a.ask and not a.check:
        p.error("--ask requires --check QUESTION")
    if (
        (a.check is not None and (not a.check or a.port))
        or not 0 <= a.port <= 65535
        or a.port == 80
    ):
        p.error("Use --check with a nonempty question or a valid --port")
    access = (
        secrets.token_urlsafe(32)
        if a.check and not a.ask
        else os.getenv("ACP_ACCESS_TOKEN")
    )
    if not access or len(access) > 4096 or not w.TOKEN.fullmatch(access):
        p.error(
            "Set ACP_ACCESS_TOKEN to a random bearer token (at least 16 characters)"
        )
    token = os.getenv("ACP_UPSTREAM_TOKEN") if a.a2a or a.mcp_url else None
    if token == access:
        p.error("Use separate upstream and ACP credentials")
    policy = Policy(max_retention_s=a.retention, max_price_micros=a.price)

    def diagnose(message):
        print(message, file=sys.stderr, flush=True)

    def probe(origin):
        home = Router([Peer(origin, access)], allow_loopback=True)
        if a.ask and origin.startswith("http://127.0.0.1:"):
            # A shell may launch the client before the listener binds. Retry
            # public discovery only, never a proposal or an acceptance.
            ready = Router([Peer(origin, access)], allow_loopback=True, timeout=0.25)
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline:
                if ANSWER in ready.discover()[origin]:
                    break
                time.sleep(0.1)
            else:
                p.error("Local bridge not ready. Check the printed origin and port.")
        result = ask(home, a.check, policy=policy)
        print(
            json.dumps(
                {
                    "status": "completed",
                    "skill": ANSWER,
                    "text": result.output["text"],
                    "offerId": result.offer["offerId"],
                    "messageId": result.message_id,
                }
            )
        )

    try:
        policy.propose(ANSWER)
        if a.ask:
            probe(a.ask)
            return
        reader = (
            mcp_reader(
                a.mcp_url or a.command,
                a.mcp,
                argument=a.argument,
                field=a.field,
                legacy=a.legacy,
                token=token,
                diagnostic=diagnose,
            )
            if a.mcp
            else a2a_reader(a.a2a, token=token, diagnostic=diagnose)
        )
        provider = read_provider(
            reader, access_token=access, retention_s=a.retention, price_micros=a.price
        )
        with serve(provider, port=a.port) as origin:
            if a.check:
                probe(origin)
            else:
                print(origin, flush=True)
                threading.Event().wait()
    except KeyboardInterrupt:
        return
    except ImportError:
        p.error("Install the MCP extra with mcp==2.3.0")
    except OutcomeUnknown:
        p.error("No verified answer. Check local diagnostics before retrying.")
    except (ValueError, OSError, RuntimeError, TimeoutError):
        p.error("Check the URL, access token, terms and available port")


if __name__ == "__main__":
    main()
