"""Optional, short-lived transport for public lookups. Never forward the console."""

from __future__ import annotations

import http.client
import os
import queue
import re
import secrets
import ssl
import subprocess
import tempfile
import threading
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path

import certifi
from connect import serve
from relay import RelayError


@contextmanager
def temporary_link(factory):
    """Use a fresh SSH identity, no agent or per-user config, no reconnect."""
    with ExitStack() as resources:
        root = Path(
            resources.enter_context(tempfile.TemporaryDirectory(prefix="acp-link-"))
        )
        env = {"HOME": str(root), "PATH": os.defpath}
        private = str(root / "client")
        subprocess.run(
            [
                "/usr/bin/ssh-keygen",
                "-q",
                "-t",
                "ed25519",
                "-f",
                private,
                "-N",
                "",
                "-C",
                "acp-connect",
            ],
            check=True,
            cwd=root,
            env=env,
            timeout=10,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        inbox = queue.Queue(maxsize=1)
        health = "/health/" + secrets.token_hex(16)

        def start(port):
            nonlocal proc, host
            proc = subprocess.Popen(
                [
                    "/usr/bin/ssh",
                    "-F",
                    "/dev/null",
                    "-T",
                    "-o",
                    "BatchMode=yes",
                    "-o",
                    "IdentityAgent=none",
                    "-o",
                    "IdentitiesOnly=yes",
                    "-i",
                    private,
                    "-o",
                    "PreferredAuthentications=publickey",
                    "-o",
                    "ServerAliveInterval=15",
                    "-o",
                    "ServerAliveCountMax=2",
                    "-o",
                    "ConnectTimeout=8",
                    "-o",
                    "ExitOnForwardFailure=yes",
                    "-o",
                    "StrictHostKeyChecking=accept-new",
                    "-o",
                    f"UserKnownHostsFile={root}/known_hosts",
                    "-p",
                    "443",
                    "-R",
                    f"0:127.0.0.1:{port}",
                    "acp@free.pinggy.io",
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                cwd=root,
                env=env,
            )

            def stop():
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(3)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
                proc.stdout.close()

            resources.callback(stop)

            def read():
                found = False
                while line := proc.stdout.readline(4096):
                    match = re.search(
                        rb"https://([a-z0-9-]{1,63}\.run\.pinggy-free\.link)(?=\s|$|\x1b)",
                        line,
                    )
                    if match and not found:
                        inbox.put(match[1].decode("ascii"))
                        found = True
                if not found:
                    inbox.put(None)

            threading.Thread(target=read, daemon=True).start()
            host = inbox.get(timeout=14)
            if not host:
                raise RelayError("offline")
            return factory(host, health)

        host = proc = None
        _, thread = resources.enter_context(serve(start, 0))
        for attempt in range(3):
            conn = http.client.HTTPSConnection(
                host,
                timeout=4,
                context=ssl.create_default_context(cafile=certifi.where()),
            )
            try:
                conn.request(
                    "POST",
                    health,
                    b"{}",
                    {"Content-Type": "application/json", "User-Agent": "ACP-Connect/1"},
                )
                r = conn.getresponse()
                if r.status == 200 and r.read(96) == b'{"ready":true}':
                    break
            except (OSError, http.client.HTTPException):
                pass
            finally:
                conn.close()
            time.sleep(0.7)
        else:
            raise RelayError("offline")
        yield "https://" + host, lambda: proc.poll() is None and thread.is_alive()
