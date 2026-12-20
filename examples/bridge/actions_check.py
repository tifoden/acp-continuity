"""Consent and recovery tests against local A2A and MCP servers only."""

import json
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from acp_continuity import ApprovalRequired, OutcomeUnknown
from acp_continuity.actions import execute

calls = []
state = "TASK_STATE_WORKING"
context = "ctx"


class Peer(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, obj):
        data = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/a2a+json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def task(self):
        result = {"id": "123", "contextId": context, "status": {"state": state}}
        if state == "TASK_STATE_COMPLETED":
            result["artifacts"] = [
                {"artifactId": "invoice", "parts": [{"text": "reserved"}]}
            ]
        return result

    def do_GET(self):
        assert self.path == "/api/tasks/123"
        self.reply(self.task())

    def do_POST(self):
        assert self.path == "/api/message:send"
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        part = req["message"]["parts"][0]
        calls.append(part)
        if "configuration" in req:
            assert req["configuration"]["returnImmediately"]
            self.reply({"task": self.task()})
        elif "lost" not in part["data"]:
            self.reply(
                {
                    "message": {
                        "messageId": "paid1",
                        "role": "ROLE_AGENT",
                        "parts": [{"text": "paid"}],
                    }
                }
            )


def denied(**kw):
    try:
        execute(**kw)
    except (ValueError, ApprovalRequired, OutcomeUnknown):
        return
    raise AssertionError("Expected refusal")


with (
    tempfile.TemporaryDirectory() as directory,
    HTTPServer(("127.0.0.1", 0), Peer) as http,
):
    threading.Thread(target=http.serve_forever, daemon=True).start()
    opts = {
        "state_dir": directory,
        "retention_s": 60,
        "approve": lambda d: True,
        "wait": 0,
    }
    params = dict(
        **opts,
        endpoint=f"http://127.0.0.1:{http.server_port}/api",
        action="payment",
        operation_id="pay",
        arguments={
            "amountMinor": 735,
            "currency": "PLN",
            "merchant": {"id": "sandbox"},
        },
    )
    denied(**{**params, "approve": lambda d: False})
    assert not calls

    def consent(details):
        assert (
            details["arguments"] == params["arguments"]
            and details["action"] == "payment"
        )
        details["arguments"]["amountMinor"] = 900
        return True

    assert execute(**{**params, "approve": consent})["text"] == "paid"
    denied(**params)
    assert calls == [{"data": params["arguments"]}]
    lost = {**params, "operation_id": "lost", "arguments": {"lost": True}}
    denied(**lost)
    denied(**lost)
    assert len(calls) == 2
    print(
        "PASS denied payment, immutable approval, duplicate and lost reply protection"
    )
    pending = {
        **params,
        "action": "reservation",
        "operation_id": "book",
        "arguments": {"date": "2030-01-01", "rooms": [{"beds": 2}]},
        "task": True,
    }
    assert execute(**pending)["status"] == "working"
    resume = {**pending, "resume": True}
    denied(**{**resume, "arguments": {"rooms": []}})
    denied(**{**resume, "token": "s" * 32})
    state = "TASK_STATE_COMPLETED"
    context = "another"
    denied(**resume)
    context = "ctx"
    assert execute(**resume)["text"] == "reserved"
    denied(**resume)
    assert len(calls) == 3
    print("PASS A2A pending reservation, restart, wrong context and changed inputs")
    read = {
        **pending,
        "action": "read",
        "operation_id": "lookup",
        "arguments": {"text": "weather"},
    }
    state = "TASK_STATE_FAILED"
    assert execute(**read)["status"] == "failed"
    assert calls[-1] == {"text": "weather"}
    http.shutdown()
    log = Path(directory) / "calls"
    mcp = dict(
        **opts,
        command=[
            sys.executable,
            str(Path(__file__).with_name("task_peer.py")),
            str(log),
        ],
        tool="deliver",
        legacy=True,
        action="message",
        operation_id="send",
        arguments={"message": "sample"},
    )
    assert execute(**mcp)["text"] == "sent"
    mcp.update(operation_id="later", task=True)
    assert execute(**mcp)["status"] == "working"
    assert execute(**mcp, resume=True)["text"] == "delivered"
    assert log.read_text() == "call\ncall\n"
    print("PASS MCP direct and durable Task message with no repeated sends")
