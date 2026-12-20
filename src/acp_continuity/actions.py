"""Single-owner, consent-gated adapter for existing MCP and A2A endpoints."""

import asyncio
import hashlib
import json
import os
import re
import secrets
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

from . import (
    ApprovalRequired,
    OutcomeUnknown,
    Peer,
    Policy,
    Provider,
    Router,
    Skill,
    serve,
)
from . import wire as w
from .adapt import _post
from .bridge import _connection, _endpoint

_ID = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}")
_FINAL = {"completed", "failed", "canceled", "rejected"}


def _review(details):
    challenge = secrets.token_hex(3)
    print(
        "Review one upstream request. The bridge fee is separate from the transaction amount.",
        file=sys.stderr,
    )
    print(json.dumps(details, ensure_ascii=True, indent=2), file=sys.stderr, flush=True)
    if not (sys.stdin.isatty() and sys.stderr.isatty()):
        return False
    print(
        f"Type {challenge} to authorize this request once. Anything else declines.",
        file=sys.stderr,
        flush=True,
    )
    return sys.stdin.readline().strip() == challenge


class Journal:
    def __init__(self, db, key, binding):
        self.db, self.key, self.binding = db, key, binding
        db.execute("PRAGMA synchronous=FULL")
        db.execute("""CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY,binding TEXT,state TEXT,task TEXT,context TEXT,version INTEGER)""")
        self.version = 0
        self.task = None
        self.context = None
        self.state = None

    def open(self, resume):
        with self.db:
            if not resume:
                self.db.execute(
                    "INSERT INTO jobs VALUES(?,?,'unknown',NULL,NULL,0)",
                    (self.key, self.binding),
                )
                return
            row = self.db.execute(
                "SELECT binding,state,task,context,version FROM jobs WHERE id=?",
                (self.key,),
            ).fetchone()
            w.check(
                row
                and row[0] == self.binding
                and row[1]
                in {"submitted", "working", "input_required", "auth_required"}
                and row[2]
            )
            _, self.state, self.task, self.context, self.version = row

    def record(self, state, task=None, context=None):
        if self.task:
            w.check(task == self.task and context == self.context)
            w.check(not (state == "submitted" and self.state != "submitted"))
        w.check(state in _FINAL or (task and _ID.fullmatch(task)))
        with self.db:
            n = self.db.execute(
                "UPDATE jobs SET state=?,task=?,context=?,version=version+1 WHERE id=? AND binding=? AND version=?",
                (
                    state,
                    None if state in _FINAL else task,
                    None if state in _FINAL else context,
                    self.key,
                    self.binding,
                    self.version,
                ),
            )
            w.check(n.rowcount == 1)
        self.state, self.task, self.context = state, task, context
        self.version += 1


def _text(part):
    w.check(
        isinstance(part.get("text"), str)
        and not {"data", "url", "raw"}.intersection(part)
    )
    return part["text"]


def _a2a(endpoint, token, args, journal, task, wait, write):
    origin, base = _endpoint(endpoint, token)
    if journal.task:
        reply = None
    else:
        part = (
            {"data": args} if write or set(args) != {"text"} else {"text": args["text"]}
        )
        msg = {"message": {"messageId": w.uid(), "role": "ROLE_USER", "parts": [part]}}
        if task:
            msg["configuration"] = {"returnImmediately": True}
        reply = _post(origin, base + "/message:send", w.encode(msg), token, a2a=True)
        if "message" in reply:
            message = reply["message"]
            w.check(
                "task" not in reply
                and message["role"] == "ROLE_AGENT"
                and message["messageId"]
            )
            (part,) = message["parts"]
            text = _text(part)
            journal.record("completed")
            return {"status": "completed", "text": text}
    end = time.monotonic() + wait
    while True:
        if reply is None:
            snapshot = _post(
                origin, base + "/tasks/" + journal.task, b"", token, a2a=True, poll=True
            )
        else:
            snapshot = reply["task"]
            reply = None
        key, context = snapshot["id"], snapshot["contextId"]
        w.check(
            _ID.fullmatch(key) and isinstance(context, str) and 0 < len(context) <= 256
        )
        raw = snapshot["status"]["state"]
        state = raw.removeprefix("TASK_STATE_").lower()
        w.check(
            raw == "TASK_STATE_" + state.upper()
            and state
            in _FINAL | {"submitted", "working", "input_required", "auth_required"}
        )
        result = {"status": state}
        if state == "completed":
            (artifact,) = snapshot["artifacts"]
            (part,) = artifact["parts"]
            result["text"] = _text(part)
        journal.record(state, key, context)
        if state not in {"submitted", "working"} or time.monotonic() + 1 > end:
            return result
        time.sleep(1)


class TaskSession:
    """MCP 2025-11-25 Tasks over the SDK transports and typed result models."""

    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer
        self.session = self

    async def rpc(self, method, params):
        from mcp import types as t
        from mcp.shared.message import SessionMessage

        identifier = w.uid()
        await self.writer.send(
            SessionMessage(
                t.JSONRPCRequest(
                    jsonrpc="2.0", method=method, id=identifier, params=params
                )
            )
        )
        for _ in range(256):
            item = await self.reader.receive()
            if isinstance(item, Exception):
                raise item
            reply = item.message
            if isinstance(reply, t.JSONRPCNotification):
                continue
            w.check(isinstance(reply, t.JSONRPCResponse) and reply.id == identifier)
            return w.decode(w.encode(reply.result))
        raise ValueError("Too many notifications")

    async def initialize(self):
        from mcp import types as t
        from mcp.shared.message import SessionMessage

        version = "2025-11-25"
        info = await self.rpc(
            "initialize",
            {
                "protocolVersion": version,
                "clientInfo": {"name": "acp-bridge", "version": "0.4.0"},
                "capabilities": {},
            },
        )
        w.check(
            info["protocolVersion"] == version
            and isinstance(
                info["capabilities"]["tasks"]["requests"]["tools"]["call"], dict
            )
        )
        await self.writer.send(
            SessionMessage(
                t.JSONRPCNotification(jsonrpc="2.0", method="notifications/initialized")
            )
        )

    async def list_tools(self):
        from mcp import types as t

        return t.ListToolsResult.model_validate(await self.rpc("tools/list", {}))

    async def send_request(self, request, model):
        payload = request.model_dump(mode="json", by_alias=True, exclude_none=True)
        w.check(payload["method"] in {"tools/call", "tasks/get", "tasks/result"})
        return model.model_validate(
            await self.rpc(payload["method"], payload["params"])
        )


async def _mcp(command, tool, token, args, journal, task, wait, write, legacy, field):
    from mcp import types as t

    def output(result):
        w.check(isinstance(result, t.CallToolResult) and not result.is_error)
        if field:
            text = result.structured_content[field]
        elif result.structured_content is not None:
            (text,) = result.structured_content.values()
        else:
            (part,) = result.content
            w.check(isinstance(part, t.TextContent))
            text = part.text
        w.check(isinstance(text, str))
        return {"status": "completed", "text": text}

    async with (
        asyncio.timeout(wait + 25),
        _connection(command, token, legacy, tasks=task) as client,
    ):
        session = client.session
        if not journal.task:
            listing = await client.list_tools()
            w.check(listing.next_cursor is None)
            (selected,) = [x for x in listing.tools if x.name == tool]
            hint = selected.annotations
            if not write:
                w.check(
                    hint and hint.read_only_hint is True and not hint.destructive_hint
                )
            if not task:
                result = output(await session.call_tool(tool, args))
                journal.record("completed")
                return result
            w.check(
                selected.execution
                and selected.execution.task_support in {"optional", "required"}
            )
            created = await session.send_request(
                t.CallToolRequest(
                    params=t.CallToolRequestParams(
                        name=tool, arguments=args, task=t.TaskMetadata()
                    )
                ),
                t.CreateTaskResult,
            )
            current = created.task
        else:
            current = None
        end = time.monotonic() + wait
        while True:
            if current is None:
                current = await session.send_request(
                    t.GetTaskRequest(
                        params=t.GetTaskRequestParams(taskId=journal.task)
                    ),
                    t.GetTaskResult,
                )
            key = current.task_id
            w.check(
                _ID.fullmatch(key) and (journal.task is None or key == journal.task)
            )
            state = "canceled" if current.status == "cancelled" else current.status
            if state == "completed":
                if not journal.task:
                    journal.record("working", key)
                payload = await session.send_request(
                    t.GetTaskPayloadRequest(
                        params=t.GetTaskPayloadRequestParams(taskId=key)
                    ),
                    t.CallToolResult,
                )
                result = output(payload)
                journal.record(state, key)
                return result
            journal.record(state, key)
            delay = max(1, (current.poll_interval or 1000) / 1000)
            if state != "working" or time.monotonic() + delay > end:
                return {"status": state}
            await asyncio.sleep(delay)
            current = None


def execute(
    *,
    operation_id,
    action,
    arguments,
    approve,
    retention_s,
    endpoint=None,
    tool=None,
    command=None,
    token=None,
    task=False,
    resume=False,
    wait=15,
    field=None,
    legacy=False,
    price_micros=0,
    state_dir=None,
):
    """Trusted host entry. The caller must supply an authenticated review callback."""
    write = action != "read"
    w.check(action in {"payment", "reservation", "message", "read"} and (write or task))
    w.check(_ID.fullmatch(operation_id) and 0 <= wait <= 60 and callable(approve))
    w.check(bool(endpoint) != bool(command) and (bool(tool) == bool(command)))
    if isinstance(command, list):
        command = command.copy()
    target = endpoint or command
    if isinstance(target, str):
        _endpoint(target, token)
    else:
        w.check(
            token is None
            and isinstance(target, list)
            and all(isinstance(x, str) for x in target)
        )
    args = w.decode(w.encode(arguments))
    w.check(args and (not token or token not in w.encode(args).decode()))
    config = {
        "operationId": operation_id,
        "action": action,
        "target": target,
        "tool": tool,
        "task": task,
        "legacy": legacy,
        "field": field,
        "arguments": args,
        "retentionSeconds": retention_s,
        "priceMicros": price_micros,
    }
    binding = hashlib.sha256(
        w.encode(
            {
                **config,
                "credential": token,
                "cwd": os.getcwd() if isinstance(target, list) else None,
            }
        )
    ).hexdigest()
    folder = Path(state_dir or Path.home() / ".acp" / "bridge")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "posix":
        w.check(
            not folder.is_symlink()
            and folder.stat().st_uid == os.getuid()
            and not folder.stat().st_mode & 0o077
        )
    with closing(
        sqlite3.connect(folder / "operations.sqlite", check_same_thread=False)
    ) as db:
        journal = Journal(db, operation_id, binding)

        def dispatch():
            out = (
                _a2a(endpoint, token, args, journal, task, wait, write)
                if endpoint
                else asyncio.run(
                    _mcp(
                        command,
                        tool,
                        token,
                        args,
                        journal,
                        task,
                        wait,
                        write,
                        legacy,
                        field,
                    )
                )
            )
            w.check(not token or token not in w.encode(out).decode())
            return {"operationId": operation_id, **out}

        if resume:
            journal.open(True)
            return dispatch()
        if db.execute("SELECT 1 FROM jobs WHERE id=?", (operation_id,)).fetchone():
            raise ValueError("Already submitted")
        allowed = False

        def consent(review):
            nonlocal allowed
            details = w.decode(w.encode({**config, "offer": review.offer}))
            allowed = approve(details) is True
            return allowed

        def invoke(data, context):
            w.check(allowed and not context and w.encode(data) == w.encode(args))
            journal.open(False)
            return dispatch()

        cap = f"acp.bridge.{action}.v1"
        effect = "write" if write else "read"
        access = secrets.token_urlsafe(32)
        skill = Skill(
            cap,
            "One reviewed bridge operation",
            invoke,
            effect=effect,
            retention_s=retention_s,
            price_micros=price_micros,
            eta_ms=20000,
        )
        provider = Provider(
            "Bridge", [skill], {access: "local"}, grants={"local": [cap]}, ttl=120
        )
        policy = Policy(
            effect=effect, max_retention_s=retention_s, max_price_micros=price_micros
        )
        with serve(provider) as origin:
            result = Router(
                [Peer(origin, access)], allow_loopback=True, timeout=min(120, wait + 45)
            ).delegate(cap, args, policy=policy, approve=consent)
            return {
                **result.output,
                "offerId": result.offer["offerId"],
                "messageId": result.message_id,
            }


def run_cli(a, parser):
    if (
        a.port
        or a.ask
        or a.check is not None
        or a.argument
        or not a.input
        or not a.id
        or bool(a.read_only) == bool(a.action)
        or not (a.action or a.task)
        or not 0 <= a.wait <= 60
    ):
        parser.error(
            "Supply --id ID --input FILE and either --action KIND or --read-only --task. Polling budget 0–60 seconds."
        )
    try:
        with open(a.input, "rb") as f:
            args = w.decode(f.read(w.LIMIT + 1))
        out = execute(
            operation_id=a.id,
            action=a.action or "read",
            arguments=args,
            approve=_review,
            retention_s=a.retention,
            price_micros=a.price,
            endpoint=a.a2a,
            tool=a.mcp,
            command=a.mcp_url or a.command or None,
            token=os.getenv("ACP_UPSTREAM_TOKEN") if a.a2a or a.mcp_url else None,
            task=a.task,
            resume=a.resume,
            wait=a.wait,
            field=a.field,
            legacy=a.legacy,
        )
        print(json.dumps(out))
    except ApprovalRequired:
        parser.error("Declined. No upstream request sent.")
    except OutcomeUnknown:
        parser.error(
            "Operation unconfirmed. Reconcile upstream. Never submit again with a new ID."
        )
    except Exception:  # noqa: BLE001 - upstream errors may include secrets
        parser.error(
            "Check input, protected state directory, credentials and operation ID. Resume only with identical settings."
        )
