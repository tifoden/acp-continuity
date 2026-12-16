"""Explicit, temporary HTTPS access to the MCP listener only."""

from __future__ import annotations

import os
import queue
import re
import shutil
import subprocess
import threading
from contextlib import contextmanager

ADDRESS = re.compile(
    r"https://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=\s|$)"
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
