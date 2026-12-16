# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==2.3.0", "uvicorn==0.58.0", "starlette==1.10.0"]
# ///
"""Run ACP Connect for one owner. Console and MCP have separate loopback ports."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import signal
import socket
import stat
import sys
import tempfile
import threading
import time
import webbrowser
from contextlib import ExitStack, closing, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from backend import HERE, Backend, agent_map, fields
from bridge import make_app
from relay import RelayError
from tunnel import require_ready, temporary_proxy

SITE = HERE.parents[1] / "site"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/connect.css": ("connect.css", "text/css"),
    "/connect.js": ("connect.js", "application/javascript"),
    "/assets/symbol.svg": ("symbol.svg", "image/svg+xml"),
    "/assets/acp.svg": ("acp.svg", "image/svg+xml"),
    "/assets/GoogleSansFlex.woff2": ("GoogleSansFlex.woff2", "font/woff2"),
    "/assets/Inter.woff2": ("Inter.woff2", "font/woff2"),
}
LIMIT = 192 * 1024
HEADERS = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": (
        "default-src 'self'; base-uri 'none'; object-src 'none'; "
        "form-action 'none'; frame-ancestors 'none'; connect-src 'self'"
    ),
}


def asset(path):
    name, media = ASSETS[path]
    for root in (
        HERE / "web",
        HERE / "web/assets",
        SITE / "brand",
        SITE / "dist/assets",
    ):
        if (root / name).is_file():
            return Response((root / name).read_bytes(), media_type=media)
    return Response(status_code=404)


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError()
    return dict(pairs)


def load_agents(path: Path) -> dict[str, list[str]]:
    """Read local labels only. Never echo user file contents or parse errors."""
    limit = 64 * 1024
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK), "rb") as file:
            if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
                raise ValueError()
            data = file.read(limit + 1)
        if len(data) > limit:
            raise ValueError()
        return agent_map(json.loads(data.decode("utf-8"), object_pairs_hook=unique))
    except RelayError as exc:
        raise SystemExit(f"Invalid --agents file. {exc}") from None
    except (OSError, ValueError, RecursionError):
        raise SystemExit(
            "Use a UTF-8 JSON file of up to 64 KiB with unique keys for --agents."
        ) from None


async def payload(request):
    if (
        request.headers.get("content-type", "").split(";")[0].strip().lower()
        != "application/json"
    ):
        raise RelayError("Expected a JSON request.")
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > LIMIT:
            raise RelayError("Request too large.")
        data.extend(part)
    body = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(body, dict):
        raise RelayError("Expected an object.")
    return body


def console(backend, port):
    host = f"127.0.0.1:{port}"

    async def route(request):
        if request.headers.getlist("host") != [host] or request.url.query:
            return Response(status_code=400)
        if request.headers.getlist("origin") not in ([], ["http://" + host]):
            return Response(status_code=403)
        path = request.url.path
        if request.method == "GET" and path in ASSETS:
            return asset(path)
        auth = request.headers.getlist("authorization")
        token = auth[0].encode("latin1") if len(auth) == 1 else b""
        actors = backend.tokens if path == "/call" else {"owner": backend.owner}
        actor = next(
            (
                a
                for a, key in actors.items()
                if secrets.compare_digest(token, b"Bearer " + key.encode())
            ),
            None,
        )
        if not actor:
            return JSONResponse({"error": "Connection unavailable."}, status_code=401)
        if request.method == "GET":
            if path == "/admin/state":
                return JSONResponse(await run_in_threadpool(backend.state))
            if path.startswith("/admin/result/"):
                job = path.removeprefix("/admin/result/")
                return JSONResponse(
                    await run_in_threadpool(
                        backend.invoke, actor, "result", {"job_id": job}
                    )
                )
            if path.startswith("/admin/setup/"):
                return JSONResponse(backend.setup(path.removeprefix("/admin/setup/")))
        if request.method == "POST":
            data = await payload(request)
            if path == "/call":
                fields(data, "action", "args")
                return JSONResponse(
                    await run_in_threadpool(
                        backend.invoke, actor, data["action"], data["args"]
                    )
                )
            if path == "/admin/submit" and backend.demo:
                return JSONResponse(await run_in_threadpool(backend.demo_request, data))
            if path == "/admin/hook":
                fields(data, "agent", "url", "key")
                return JSONResponse(backend.set_hook(**data))
            actions = {
                "/admin/submit": "delegate",
                "/admin/cancel": "cancel",
                "/admin/approve": "approve",
            }
            if path in actions:
                return JSONResponse(
                    await run_in_threadpool(backend.invoke, actor, actions[path], data)
                )
        return Response(status_code=404)

    async def app(scope, receive, send):
        if scope["type"] == "lifespan":
            await receive()
            await send({"type": "lifespan.startup.complete"})
            await receive()
            await send({"type": "lifespan.shutdown.complete"})
            return
        if scope["type"] != "http":
            return await send({"type": "websocket.close", "code": 1008})
        try:
            response = await route(Request(scope, receive))
        except RelayError as exc:
            response = JSONResponse({"error": str(exc)}, status_code=400)
        except (ValueError, TypeError, RecursionError, UnicodeError):
            response = JSONResponse({"error": "Invalid request."}, status_code=400)
        except Exception:  # noqa: BLE001 - redact private client data at the HTTP boundary
            response = JSONResponse(
                {"error": "Connection unavailable."}, status_code=503
            )
        response.headers.update(HEADERS)
        await response(scope, receive, send)

    return app


@contextmanager
def serve(factory, port):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
        addr = sock.getsockname()[1]
        server = uvicorn.Server(
            uvicorn.Config(
                factory(addr),
                proxy_headers=False,
                access_log=False,
                log_config=None,
                server_header=False,
                lifespan="on",
                ws="none",
                log_level="error",
                timeout_keep_alive=5,
                timeout_graceful_shutdown=3,
                limit_concurrency=32,
            )
        )
        thread = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            stop = time.monotonic() + 10
            while not server.started:
                if not thread.is_alive() or time.monotonic() > stop:
                    raise SystemExit("Listener did not start.")
                time.sleep(0.03)
            yield addr, thread
        finally:
            server.should_exit = True
            thread.join(6)


def run(options):
    public_host = None
    agents = None
    if getattr(options, "agents", None) is not None:
        if options.demo:
            raise SystemExit("Use --agents in personal mode only, without --demo.")
        agents = load_agents(options.agents)
    if options.quick_tunnel and (options.demo or options.public_url):
        raise SystemExit("Choose just one of --demo, --quick-tunnel or --public-url.")
    if options.public_url:
        url = urlsplit(options.public_url)
        if (
            options.demo
            or url.scheme != "https"
            or not url.hostname
            or url.username
            or url.password
            or url.path != "/mcp"
            or url.query
            or url.fragment
        ):
            raise SystemExit(
                "Use a dedicated HTTPS URL ending in /mcp in personal mode."
            )
        public_host = url.netloc
    with ExitStack() as stack:
        data = Path(
            stack.enter_context(tempfile.TemporaryDirectory(prefix="acp-connect-"))
        )
        backend = stack.enter_context(
            closing(
                Backend(demo=options.demo, public_url=options.public_url, agents=agents)
            )
        )
        backend.arithmetic_only = options.arithmetic_only or options.quick_tunnel
        port, ui = stack.enter_context(
            serve(lambda p: console(backend, p), options.port)
        )
        base = f"http://127.0.0.1:{port}"
        threads = [ui]
        tunnel = None
        if not options.demo:
            backend.profiles(data, base)
            proxies = stack.enter_context(ExitStack())

            def endpoint(mcp_port):
                nonlocal tunnel, public_host
                if options.quick_tunnel:
                    print(
                        "Creating a public, bearer-protected MCP endpoint via Cloudflare for 30 minutes.",
                        flush=True,
                    )
                    public_host, tunnel = proxies.enter_context(
                        temporary_proxy(mcp_port, data)
                    )
                return make_app(backend, public_host=public_host)

            bound, tools = stack.enter_context(serve(endpoint, options.mcp_port))
            # Withdraw public forwarding while the MCP port is still reserved.
            # The earlier ExitStack also covers a listener that failed to start.
            stack.callback(proxies.close)
            threads.append(tools)
            if options.quick_tunnel:
                require_ready(public_host, tunnel)
                backend.public_url = "https://" + public_host + "/mcp"
            print(f"MCP listener: http://127.0.0.1:{bound}/mcp (bearer required)")
        link = base + "/#key=" + backend.owner
        print(f"ACP Connect · {'Local demo' if options.demo else 'Personal relay'}")
        if not (options.open and webbrowser.open(link)):
            print("Private console link (do not share):", link)
        print(
            "Press Ctrl+C to stop. Pending requests and connections end with this session.",
            flush=True,
        )
        try:
            deadline = time.monotonic() + 1800
            while all(t.is_alive() for t in threads):
                if tunnel is not None:
                    if tunnel.poll() is not None:
                        raise SystemExit(
                            "Temporary HTTPS connection ended. Session closed."
                        )
                    if time.monotonic() >= deadline:
                        print("The 30-minute sharing session has ended.")
                        return
                time.sleep(0.4)
            raise SystemExit("A listener stopped.")
        except KeyboardInterrupt:
            pass


def stop_session(signum, frame):
    # Unwind ExitStack so a service stop also closes the tunnel and profiles.
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop_session)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, stop_session)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--demo", action="store_true", help="Isolated, local sample responders"
    )
    parser.add_argument(
        "--agents",
        type=Path,
        metavar="FILE",
        help="JSON object mapping 2 to 8 agent IDs to unique domain lists",
    )
    parser.add_argument(
        "--quick-tunnel",
        action="store_true",
        help="Open a public 30-minute Cloudflare Quick Tunnel for MCP only",
    )
    parser.add_argument(
        "--arithmetic-only",
        action="store_true",
        help="Restrict questions and results to integer arithmetic",
    )
    parser.add_argument("--open", action="store_true", help="Open the owner console")
    parser.add_argument(
        "--port", type=int, default=0, help="Private loopback console port"
    )
    parser.add_argument(
        "--mcp-port", type=int, default=0, help="Separate MCP port for proxying"
    )
    parser.add_argument(
        "--public-url", help="Existing, trusted HTTPS proxy to the MCP port only"
    )
    try:
        run(parser.parse_args())
    except OSError:
        sys.exit(
            "Could not open a local listener or profile. Check ports and permissions."
        )
