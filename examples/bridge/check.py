"""Real CLI, MCP stdio, Streamable HTTP and A2A HTTP+JSON smoke tests."""

import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import uvicorn
from catalog import server
from desk import Desk, HTTPServer

from acp_continuity import Peer, Policy, Router, serve
from acp_continuity.answer import ask
from acp_continuity.bridge import read_provider

root = Path(__file__).resolve().parent
token = secrets.token_urlsafe()
upstream = secrets.token_urlsafe()
env = dict(os.environ, ACP_ACCESS_TOKEN=token, ACP_UPSTREAM_TOKEN=upstream)
cli = [sys.executable, "-m", "acp_continuity.bridge", "--retention", "0"]
calls = []


def run(*args, reject=False):
    proc = subprocess.run(
        [*cli, *args], check=False, env=env, timeout=35, capture_output=True, text=True
    )
    assert all(t not in proc.stdout + proc.stderr for t in (token, upstream))
    if reject:
        assert proc.returncode != 0
        return proc.stderr
    assert proc.returncode == 0, proc.stderr
    result = json.loads(proc.stdout)
    assert result["status"] == "completed" and result["offerId"] and result["messageId"]
    return result["text"]


class Protected(Desk):
    def send_header(self, key, value):
        if key == "Content-Type" and len(calls) == 1:
            value = "application/json; charset=utf-8"
        super().send_header(key, value)

    def do_POST(self):
        calls.append(self.headers.get("Authorization") == "Bearer " + upstream)
        if not calls[-1]:
            return self.send_error(403)
        super().do_POST()


with HTTPServer(("127.0.0.1", 0), Protected) as desk:
    threading.Thread(target=desk.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{desk.server_port}/desk"
    run("--a2a", url, "--check", "south", reject=True)
    assert calls == []
    assert (
        run("--a2a", url + "/message:send", "--read-only", "--check", "north")
        == "Open until 18:00"
    )
    listener = subprocess.Popen(
        [*cli, "--a2a", url, "--read-only"], env=env, stdout=subprocess.PIPE, text=True
    )
    try:
        origin = listener.stdout.readline().strip()
        assert run("--ask", origin, "--check", "south") == "Open until 20:00"
        env["ACP_ACCESS_TOKEN"] = secrets.token_urlsafe()
        run("--ask", origin, "--check", "withheld", reject=True)
        env["ACP_ACCESS_TOKEN"] = token
        assert calls == [True, True]
        env["ACP_UPSTREAM_TOKEN"] = secrets.token_urlsafe()
        assert "HTTP 403" in run(
            "--a2a", url, "--read-only", "--check", "north", reject=True
        )
        assert calls == [True, True, False]
        env["ACP_UPSTREAM_TOKEN"] = upstream
    finally:
        listener.terminate()
        listener.wait(timeout=5)
        desk.shutdown()
print(
    "PASS A2A direct messages, distinct bearer credentials and one upstream call per accepted read"
)

stdio = [
    "--read-only",
    "--check",
    "pens",
    "--mcp",
    "stock",
    "--",
    sys.executable,
    str(root / "catalog.py"),
]
assert run(*stdio) == "12 available"
error = run(*stdio[:-1], str(root / "absent.py"), reject=True)
assert "No tool call sent" in error
print("PASS MCP stdio and startup diagnostic")

with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    url = f"http://127.0.0.1:{sock.getsockname()[1]}/mcp"
    app = server.streamable_http_app()

    async def authorized(scope, receive, send):
        if scope["type"] == "http":
            assert (
                dict(scope["headers"])[b"authorization"]
                == ("Bearer " + upstream).encode()
            )
        await app(scope, receive, send)

    http = uvicorn.Server(uvicorn.Config(authorized, log_level="error"))
    thread = threading.Thread(target=http.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        for _ in range(100):
            if http.started:
                break
            time.sleep(0.05)
        assert http.started
        assert (
            run("--read-only", "--check", "pencils", "--mcp", "stock", "--mcp-url", url)
            == "24 available"
        )
    finally:
        http.should_exit = True
        thread.join(5)
print("PASS authenticated MCP Streamable HTTP")

seen = []


def reader(question):
    seen.append(question)
    return question


with serve(read_provider(reader, access_token=token, retention_s=20)) as origin:
    home = Router([Peer(origin, token)], allow_loopback=True)
    from acp_continuity import NoMatch

    try:
        ask(home, "withheld")
    except NoMatch:
        pass
    else:
        raise AssertionError("Unexpected agreement")
    assert not seen
    ask(home, "shared", policy=Policy(max_retention_s=20))
    assert seen == ["shared"]
print("PASS incompatible retention prevents disclosure")
