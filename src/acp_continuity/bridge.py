"""Wrap one reviewed read-only specialist without changing its server."""

import argparse
import asyncio
import json
import os
import re
import secrets
import threading
from urllib.parse import urlsplit

from . import OutcomeUnknown, Peer, Policy, Provider, Router, serve
from . import wire as w
from .adapt import _post
from .answer import ANSWER, answer_skill, ask
from .transport import verify_origin


def a2a_reader(endpoint, *, token=None):
    """A2A 1.0 HTTP+JSON direct messages to a pinned interface."""
    url = urlsplit(endpoint)
    origin = f"{url.scheme}://{url.netloc}"
    verify_origin(origin, allow_loopback=True)
    path = url.path.rstrip("/")
    w.check(
        endpoint == origin + url.path and re.fullmatch(r"(/[a-zA-Z0-9_.~-]+)*", path)
    )
    w.check(not {".", ".."}.intersection(path.split("/")))
    if token is not None:
        w.check(len(token) <= 4096 and w.TOKEN.fullmatch(token))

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
            origin, path + "/message:send", w.encode(payload), token, a2a=True
        )
        if "task" in reply:
            raise ValueError("Expected a direct message, received a Task")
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


def mcp_reader(command, tool, *, argument=None, field=None):
    """One MCP stdio tool, one string input, one text output."""
    from mcp import Client, StdioServerParameters, types

    w.check(command and not isinstance(command, str) and tool)
    server = StdioServerParameters(command=command[0], args=list(command[1:]))

    async def run(question):
        async with asyncio.timeout(20), Client(server) as client:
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
            if hints and (
                hints.read_only_hint is False or hints.destructive_hint is True
            ):
                raise ValueError("Tool conflicts with read-only grant")
            schema = selected.input_schema
            props = schema.get("properties", {})
            key = argument or (next(iter(props)) if len(props) == 1 else None)
            if (
                not key
                or props.get(key, {}).get("type") != "string"
                or set(schema.get("required", [])) - {key}
            ):
                raise ValueError("Select one string argument with --argument")
            result = await client.session.call_tool(tool, {key: question})
            if not isinstance(result, types.CallToolResult) or result.is_error:
                raise ValueError("MCP tool did not return a result")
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

    return lambda question: asyncio.run(run(question))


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
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    upstream = p.add_mutually_exclusive_group(required=True)
    upstream.add_argument(
        "--mcp", metavar="TOOL", help="stdio tool name. Append -- COMMAND ARG..."
    )
    upstream.add_argument("--a2a", metavar="URL", help="HTTP+JSON interface base URL")
    upstream.add_argument(
        "--ask", metavar="ORIGIN", help="query an existing ACP bridge"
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
    p.add_argument("command", nargs=argparse.REMAINDER)
    a = p.parse_args()
    if a.command[:1] == ["--"]:
        a.command.pop(0)
    if bool(a.mcp) != bool(a.command) or (not a.mcp and (a.argument or a.field)):
        p.error(
            "MCP requires --mcp TOOL followed by -- COMMAND ARG... after all options"
        )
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
    token = os.getenv("ACP_UPSTREAM_TOKEN") if a.a2a else None
    if token == access:
        p.error("Use separate upstream and ACP credentials")
    policy = Policy(max_retention_s=a.retention, max_price_micros=a.price)

    def probe(origin):
        home = Router([Peer(origin, access)], allow_loopback=True)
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
            mcp_reader(a.command, a.mcp, argument=a.argument, field=a.field)
            if a.mcp
            else a2a_reader(a.a2a, token=token)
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
        p.error(
            "Unconfirmed execution. Check upstream logs and output mapping before retrying."
        )
    except (ValueError, OSError, RuntimeError, TimeoutError):
        p.error("Check the URL, access token, terms and available port")


if __name__ == "__main__":
    main()
