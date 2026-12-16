"""End-to-end zero-vendor-change pilot. All endpoints are disposable loopback fixtures."""

from __future__ import annotations

import asyncio
import json
import secrets
import sys
import tempfile
import threading
from contextlib import ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from mcp import Client, StdioServerParameters

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))
from acp_continuity import serve
from acp_continuity.adapt import adapt


@contextmanager
def existing_bot():
    seen = []

    class Service(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen.append((self.path, self.headers.get("Authorization"), data))
            body = json.dumps(
                {"answer": "Cedar Park", "ignored": {"nextAction": "never forward"}}
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), Service) as server:
        worker = threading.Thread(
            target=server.serve_forever, args=(0.05,), daemon=True
        )
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", seen
        finally:
            server.shutdown()
            worker.join()


async def run():
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        cfg = json.loads((ROOT / "integrations/http/bot.json").read_text())
        rows, env, requests, keys = [], {}, [], []
        for alias, eta in [("slow", 2500), ("map", 200), ("dev", 50)]:
            origin, seen = stack.enter_context(existing_bot())
            native, access = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            keys.append(native)
            requests.append(seen)
            provider = adapt(
                dict(cfg, origin=origin, name=alias, etaMs=eta),
                access,
                upstream_token=native,
                allow_loopback=True,
            )
            rows.append(
                {
                    "domain": "coding" if alias == "dev" else "places",
                    "origin": stack.enter_context(serve(provider)),
                    "alias": alias,
                }
            )
            env["ACP_CONSULT_TOKEN_" + alias.upper()] = access
        config = tmp / "directory.json"
        config.write_text(json.dumps({"locale": "en-US", "peers": rows}))
        params = StdioServerParameters(
            command=sys.executable,
            env=env,
            args=[
                "-B",
                str(ROOT / "integrations/consult/server.py"),
                "--config",
                str(config),
                "--allow-loopback",
            ],
        )
        question = "Where can I take a walk in Old Town?"
        async with Client(params, read_timeout_seconds=15) as host:
            result = await host.call_tool(
                "ask_specialist", {"domain": "places", "question": question}
            )
            if result.is_error or result.structured_content != {
                "domain": "places",
                "provider": "map",
                "text": "Cedar Park",
                "sources": [],
            }:
                raise RuntimeError("The selected answer did not match the fixture")
        if requests != [
            [],
            [("/v1/answer", "Bearer " + keys[1], {"question": question})],
            [],
        ]:
            raise RuntimeError("Unexpected upstream disclosure")
        print(
            "PASS  MCP stdio → ACP → HTTP JSON • places/map → Cedar Park • native calls [0, 1, 0]"
        )


if __name__ == "__main__":
    asyncio.run(run())
