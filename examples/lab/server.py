"""Run three actual loopback providers per request. All records and prices are fixtures."""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import webbrowser
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parents[1] / "src"))
from acp_continuity import NoMatch, Peer, Policy, Provider, Router, Skill, serve  # noqa: E402

SKILL = "org.example.places.v1"
SERVICES = [
    ("Local Guide", 0, 350, ("district",), ("Maple Café", "The Reading Room")),
    ("Fast Find", 2000, 80, ("district",), ("River Patio", "Market Lane")),
    ("City Index", 0, 90, ("district", "phone"), ("The Annex", "Cedar Terrace")),
]


class Observed(Provider):
    """Capture only fixture payloads at the receiver. Never capture headers."""

    def dispatch(self, authorization, request):
        body = request["message"]["parts"][0]["data"]
        reply = super().dispatch(authorization, request)
        if body["op"] == "propose":
            self.proposal = body
            self.terms = reply["message"]["parts"][0]["data"]
        else:
            self.sent = {k: body[k] for k in ("input", "context")}
        return reply


def simulate(options):
    if type(options) is not dict or set(options) != {
        "query",
        "district",
        "share",
        "paid",
    }:
        raise ValueError
    query, district = options["query"], options["district"]
    if (
        not isinstance(query, str)
        or not 1 <= len(query.strip()) <= 80
        or district not in ("Riverside", "Old Town")
        or any(type(options[k]) is not bool for k in ("share", "paid"))
    ):
        raise ValueError
    memory = {"district": district, "phone": "private", "preference": "walking"}
    policy = Policy(
        locale="en-US",
        max_price_micros=2000 if options["paid"] else 0,
        max_eta_ms=150 if options["paid"] else 30000,
        allowed_context=("district",) if options["share"] else (),
    )
    with ExitStack() as stack:
        services = {}
        peers = []
        for name, price, eta, keys, places in SERVICES:

            def lookup(data, context, choices=places):
                place = choices[int(context["district"] == "Old Town")]
                return {
                    "place": place,
                    "note": f"Sample match for “{data['query']}” in {context['district']}.",
                }

            skill = Skill(
                SKILL,
                "Sample place search",
                lookup,
                ("en-US",),
                keys,
                price_micros=price,
                eta_ms=eta,
            )
            token = secrets.token_urlsafe(32)
            provider = Observed(name, [skill], {token: "local-user"})
            provider.sent = None
            origin = stack.enter_context(serve(provider))
            services[origin] = provider
            peers.append(Peer(origin, token))
        router = Router(peers, allow_loopback=True)
        try:
            result = router.delegate(
                SKILL, {"query": query.strip()}, memory=memory, policy=policy
            )
            decisions = result.decisions
            selected, output = services[result.provider].name, result.output
            local = f"Try {output['place']}. Since you enjoy {memory['preference']}, you could take a stroll nearby."
        except NoMatch as exc:
            decisions = exc.decisions
            selected, output = None, None
            local = "Every eligible search service needs a district. Turn on district sharing to try again."
        candidates = []
        for decision in decisions:
            service = services[decision.provider]
            q = service.terms
            candidates.append(
                {
                    "name": service.name,
                    "reason": decision.reason,
                    "price": q.get("priceMicros"),
                    "eta": q.get("etaMs"),
                    "keys": q.get("requiredContext", []),
                    "sent": service.sent,
                }
            )
        return {
            "candidates": candidates,
            "selected": selected,
            "output": output,
            "local": local,
            "proposal": next(iter(services.values())).proposal,
        }


class Lab(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, content, mime="application/json", status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        )
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/favicon.ico":
            return self.send(b"", "image/x-icon", 204)
        if self.path == "/":
            return self.send((ROOT / "index.html").read_bytes(), "text/html")
        return self.send(b"{}", status=404)

    def do_POST(self):
        try:
            origin = self.headers.get("Origin")
            local = f"127.0.0.1:{self.server.server_port}"
            if (
                self.path != "/run"
                or self.headers.get("Host") != local
                or (origin and urlparse(origin).netloc != local)
                or self.headers.get_content_type() != "application/json"
            ):
                return self.send(b"{}", status=403)
            size = int(self.headers["Content-Length"])
            if not 1 <= size <= 4096:
                raise ValueError
            data = simulate(json.loads(self.rfile.read(size).decode()))
            content = json.dumps(data, ensure_ascii=False).encode()
        except (ValueError, TypeError):
            return self.send(b"{}", status=400)
        except Exception:
            return self.send(b"{}", status=500)
        return self.send(content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=0)
    parser.add_argument("--open", action="store_true", help="open the lab in a browser")
    args = parser.parse_args()
    port = args.port
    with ThreadingHTTPServer(("127.0.0.1", port), Lab) as server:
        print(
            f"ACP Continuity lab → http://127.0.0.1:{server.server_port}/", flush=True
        )
        if args.open:
            webbrowser.open(f"http://127.0.0.1:{server.server_port}/")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
