"""Use the official MCP client against real stdio pipes and loopback HTTP."""

import asyncio
import json
import secrets
import socket
import sys
import tempfile
import threading
import unittest
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import httpx2
    import uvicorn
    from mcp import Client, StdioServerParameters
    from mcp.client.streamable_http import streamable_http_client
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("ACP Connect requires mcp==2.3.0") from None

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bridge import _profile, make_app


class Stub:
    def __init__(self):
        self.tokens = {name: secrets.token_urlsafe(32) for name in ["orca", "grok"]}
        self.calls = []

    def invoke(self, actor, action, args):
        self.calls.append((actor, action, args))
        if args.get("job_id") == "error":
            raise ValueError(self.tokens[actor])
        if args.get("job_id") == "echo":
            return {"answer": self.tokens[actor]}
        return {"bot": actor, "op": action, "args": args}


@asynccontextmanager
async def serve(app):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        config = uvicorn.Config(app, log_level="error", access_log=False, lifespan="on")
        server = uvicorn.Server(config)
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(5):
                while not server.started:
                    if task.done():
                        raise RuntimeError("uvicorn exited before startup")
                    await asyncio.sleep(0.01)
            yield f"http://127.0.0.1:{sock.getsockname()[1]}/mcp"
        finally:
            server.should_exit = True
            await task


def profile(path, token, port):
    path.write_text(
        json.dumps({"url": f"http://127.0.0.1:{port}/call", "token": token})
    )
    path.chmod(0o600)


class Tests(unittest.TestCase):
    def test_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp, "bot.json")
            token = secrets.token_urlsafe(32)
            profile(file, token, 54321)
            self.assertEqual(_profile(file), (54321, token))
            alias = Path(tmp, "alias")
            alias.symlink_to(file)
            with self.assertRaises(OSError):
                _profile(alias)
            file.chmod(0o640)
            with self.assertRaises(ValueError):
                _profile(file)
            file.chmod(0o600)
            for url in (
                "http://example.org:1234/call",
                "http://127.0.0.1:1234/admin",
                "http://127.0.0.1:1234/call?bot=grok",
            ):
                file.write_text(json.dumps({"url": url, "token": token}))
                with self.assertRaises(ValueError):
                    _profile(file)

    def test_duplicate_tokens(self):
        stub = Stub()
        stub.tokens["grok"] = stub.tokens["orca"]
        with self.assertRaises(ValueError):
            make_app(stub)

    async def exercise(self, client, actor, token):
        calls = {
            "routes": {},
            "delegate": {
                "request_id": "r-123",
                "domain": "coding",
                "question": "안녕!",
            },
            "claim": {},
            "result": {"job_id": "123"},
            "complete": {"job_id": "123", "answer": "42"},
            "cancel": {"job_id": "123"},
        }
        tools = (await client.list_tools()).tools
        self.assertEqual({tool.name for tool in tools}, {"acp_" + op for op in calls})
        self.assertEqual(
            {tool.name for tool in tools if tool.annotations.read_only_hint},
            {"acp_routes", "acp_result"},
        )
        for op, args in calls.items():
            result = await client.call_tool("acp_" + op, args)
            self.assertFalse(result.is_error, result.content)
            self.assertEqual(
                result.structured_content, {"bot": actor, "op": op, "args": args}
            )
            self.assertEqual(
                json.loads(result.content[0].text), result.structured_content
            )
        for op, args in [
            ("claim", {"actor": "owner"}),
            ("delegate", {**calls["delegate"], "recipient": "orca"}),
            ("delegate", {**calls["delegate"], "question": token}),
            ("complete", {"job_id": "123"}),
            ("routes", {"url": "http://example.org"}),
            ("result", {"job_id": "error"}),
            ("result", {"job_id": "echo"}),
        ]:
            result = await client.call_tool("acp_" + op, args)
            self.assertTrue(result.is_error, result.content)
            self.assertIsNone(result.structured_content)
            self.assertNotIn(token, result.content[0].text)

    def test_streamable_http(self):
        asyncio.run(self.http())

    async def http(self):
        stub = Stub()
        app = make_app(stub, public_host="relay.example.org")

        async def run_client(url, actor, mode):
            token = stub.tokens[actor]
            headers = {"Authorization": "Bearer " + token}
            if actor == "orca":
                headers["Host"] = "relay.example.org"
            async with httpx2.AsyncClient(headers=headers, trust_env=False) as http:
                stream = streamable_http_client(url, http_client=http)
                async with Client(stream, mode=mode, read_timeout_seconds=5) as bot:
                    await self.exercise(bot, actor, token)

        async with serve(app) as url:
            auth = {"Authorization": "Bearer " + stub.tokens["orca"]}
            async with httpx2.AsyncClient(trust_env=False) as http:
                for headers, expected in (
                    ({}, 401),
                    ({"Authorization": "Bearer invalid"}, 401),
                    ({**auth, "Origin": "https://example.org"}, 403),
                    ({**auth, "Mcp-Session-Id": "other-client"}, 403),
                    ({**auth, "Host": "example.org"}, 421),
                ):
                    response = await http.post(url, headers=headers, json={})
                    self.assertEqual(response.status_code, expected)
                response = await http.get(
                    url.replace("/mcp", "/admin/state"), headers=auth
                )
                self.assertEqual(response.status_code, 404)
            await asyncio.gather(
                run_client(url, "orca", "legacy"), run_client(url, "grok", "auto")
            )
        self.assertEqual(len(stub.calls), 2 * 8)

    def test_stdio(self):
        stub = Stub()
        token = stub.tokens["orca"]

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                if (
                    self.path != "/call"
                    or self.headers.get("Authorization") != "Bearer " + token
                ):
                    self.send_error(401)
                    return
                payload = json.loads(
                    self.rfile.read(int(self.headers["Content-Length"]))
                )
                try:
                    data = stub.invoke("orca", **payload)
                except ValueError:
                    self.send_error(400)
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

        async def run(file):
            params = StdioServerParameters(
                command=sys.executable,
                args=["-B", str(HERE / "bridge.py"), "--profile", str(file)],
            )
            async with Client(params, read_timeout_seconds=10) as bot:
                await self.exercise(bot, "orca", token)

        with (
            tempfile.TemporaryDirectory() as tmp,
            ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server,
        ):
            file = Path(tmp, "orca.json")
            profile(file, token, server.server_port)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                asyncio.run(run(file))
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual(len(stub.calls), 8)


if __name__ == "__main__":
    unittest.main(verbosity=2)
