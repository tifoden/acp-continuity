"""Explicit, temporary HTTPS access to the MCP listener only."""

from __future__ import annotations

import os
import queue
import re
import shutil
import subprocess
import threading
import time
from contextlib import closing, contextmanager
from http.client import HTTPException, HTTPSConnection

ADDRESS = re.compile(
    r"https://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=\s|$)"
)


def _challenge(host, timeout):
    # A direct TLS request can't inherit proxy settings, follow a redirect or
    # forward credentials. Never supply a bot token, even for a health check.
    try:
        with closing(HTTPSConnection(host, timeout=timeout)) as connection:
            connection.request("GET", "/mcp")
            with connection.getresponse() as response:
                return (
                    response.status == 401
                    and response.getheader("WWW-Authenticate", "").strip().lower()
                    == "bearer"
                )
    except (HTTPException, OSError):
        return False


def require_ready(host, process):
    """Allow DNS and edge routing to settle before publishing the MCP URL."""
    deadline = time.monotonic() + 35
    while process.poll() is None:
        left = deadline - time.monotonic()
        if left <= 0:
            break
        if _challenge(host, min(5, left)):
            if process.poll() is None and time.monotonic() < deadline:
                return
            break
        time.sleep(max(0, min(2, deadline - time.monotonic())))
    raise SystemExit(
        "The temporary HTTPS endpoint did not return the expected MCP authentication "
        "challenge. Session closed. Check DNS or use --public-url."
    )


@contextmanager
def temporary_proxy(port, directory):
    """Start an isolated Quick Tunnel. Never read a named tunnel configuration."""
    exe = shutil.which("cloudflared")
    if not exe:
        raise SystemExit("Install Cloudflare's cloudflared command for --quick-tunnel.")
    # Do not inherit other tunnel tokens or account settings.
    env = {"HOME": str(directory), "PATH": os.defpath}
    process = subprocess.Popen(
        [exe, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"],
        cwd=directory,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    ready = queue.Queue()

    def drain():
        for line in process.stdout:
            match = ADDRESS.search(line.decode("ascii", "replace"))
            if match:
                ready.put(match[1])
        ready.put(None)

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    try:
        try:
            host = ready.get(timeout=25)
        except queue.Empty:
            host = None
        if not host or process.poll() is not None:
            raise SystemExit(
                "No temporary HTTPS address. Check cloudflared or use --public-url."
            )
        yield host, process
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(4)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        reader.join(2)
        process.stdout.close()
