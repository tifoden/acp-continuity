"""Optional bot wakeups. A webhook is a hint, never a result or a job credential."""

from __future__ import annotations

import ipaddress
import json
import re
import socket
import ssl
from dataclasses import dataclass, field
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlsplit

DOMAINS = {
    "grok": ("grok.com", "x.ai", "cursor.com"),
    "orca": ("orca.dev", "onorca.dev"),
}


@dataclass(frozen=True)
class Hook:
    agent: str
    url: str = field(repr=False)
    key: str = field(default="", repr=False)

    def __post_init__(self):
        try:
            if not (
                self.agent in DOMAINS
                and isinstance(self.url, str)
                and self.url.isascii()
                and 1 <= len(self.url) <= 2048
                and not re.search(r"[\x00-\x20\x7f\\#]", self.url)
            ):
                raise ValueError()
            parts = urlsplit(self.url)
            host = parts.hostname or ""
            if (
                parts.scheme != "https"
                or parts.netloc != host
                or not parts.path.strip("/")
                or len(host) > 253
                or not all(
                    re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                    for label in host.split(".")
                )
                or not any(
                    host == d or host.endswith("." + d) for d in DOMAINS[self.agent]
                )
            ):
                raise ValueError()
        except (ValueError, UnicodeError):
            raise ValueError(
                "Expected an HTTPS webhook URL on the selected service."
            ) from None
        if self.agent == "grok":
            if not isinstance(self.key, str) or not re.fullmatch(
                r"[!-~]{12,2048}", self.key
            ):
                raise ValueError(
                    "Enter the Grok webhook key without the Bearer prefix."
                )
        elif self.key != "":
            raise ValueError("Only URL-based Orca hooks are supported.")

    def wake(self, event: str, job_id: str):
        # No proxy, redirects, cookies, application data or body logging.
        # Only dial the exact IP address checked below, retaining TLS SNI.
        target = urlsplit(self.url)
        host = target.hostname
        headers = {"Content-Type": "application/json"}
        if self.key:
            headers["Authorization"] = "Bearer " + self.key
        data = json.dumps({"event": event, "job_id": job_id}).encode()
        connection = HTTPSConnection(host, timeout=6)
        try:
            answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            for family, kind, proto, _, addr in answers:
                ip = ipaddress.ip_address(addr[0])
                if not ip.is_global or ip.is_multicast or ip.is_reserved:
                    return "blocked"
            family, kind, proto, _, addr = answers[0]
            with socket.socket(family, kind, proto) as raw:
                raw.settimeout(6)
                raw.connect(addr)
                connection.sock = ssl.create_default_context().wrap_socket(
                    raw, server_hostname=host
                )
                path = target.path + ("?" + target.query if target.query else "")
                connection.request("POST", path, body=data, headers=headers)
                response = connection.getresponse()
                return "accepted" if 200 <= response.status < 300 else "unconfirmed"
        except (HTTPException, OSError, IndexError, ValueError):
            return "unconfirmed"
        finally:
            connection.close()
