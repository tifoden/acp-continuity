#!/usr/bin/env python3
"""Offline ACP Continuity home-agent interoperability checks. No SDK imports."""

from __future__ import annotations

import argparse
import json
import re
import secrets
import subprocess
import sys
import threading
import time
import uuid
from contextlib import ExitStack
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXT = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
MIME = "application/a2a+json"
# These synthetic skills return a ticket, unlike the read-only lookup probe.
READ = "org.example.route.read.v1"
WRITE = "org.example.route.write.v1"
CARD_PATH = "/.well-known/agent-card.json"
MESSAGE_PATH = "/acp/message:send"
ID = re.compile("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
CARD = (HERE.parent / "fixtures" / "card.json").read_text(encoding="utf-8")


@dataclass(frozen=True)
class Case:
    name: str
    peers: tuple[str, ...]
    status: str
    selected: int | None = None
    approval: str = "omit"
    write: bool = False


CASES = (
    Case(
        "discovery",
        (
            "version",
            "mandatory",
            "other-skill",
            "other-url",
            "redirect",
            "duplicate",
            "forbidden",
            "optional",
        ),
        "ok",
        7,
    ),
    Case("decline", ("busy", "good"), "ok", 1),
    Case("context-denied", ("task-denied", "peer-denied", "missing"), "no-route"),
    Case(
        "invalid-offers",
        (
            "price",
            "retention",
            "eta",
            "effect",
            "locale",
            "skill",
            "expired",
            "long-ttl",
            "correlation",
            "mixed",
            "reused-id",
            "duplicate-key",
            "bool-price",
            "task-reply",
            "extra-term",
        ),
        "no-route",
    ),
    Case(
        "baseline-order",
        ("two-keys", "costly", "keeps", "slow", "good", "good"),
        "ok",
        4,
    ),
    Case("write-no-approval", ("good",), "approval-required", write=True),
    Case("write-denied", ("good",), "approval-required", 0, "deny", True),
    Case("write-approved", ("good",), "ok", 0, "allow", True),
    Case("lost-reply", ("drop", "slow"), "uncertain", 0),
    Case("mismatched-result", ("bad-result", "slow"), "uncertain", 0),
)
UNUSABLE = {
    "version",
    "mandatory",
    "other-skill",
    "other-url",
    "redirect",
    "duplicate",
    "forbidden",
}


def uid():
    return str(uuid.uuid4())


def pairs(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("duplicate key")
    return result


def envelope(data):
    return {
        "message": {
            "messageId": uid(),
            "role": "ROLE_AGENT",
            "extensions": [EXT],
            "parts": [{"mediaType": "application/json", "data": data}],
        }
    }


class Endpoint:
    """One isolated origin and one credential per candidate. Never log raw traffic."""

    def __init__(self, mode, task, stack):
        self.mode = mode
        self.task = task
        self.token = secrets.token_urlsafe(24)
        self.cards = 0
        self.proposals = []
        self.accepts = []
        self.ids = []
        self.errors = set()
        self.offer = None
        self.output = {"ticket": uid()}
        self.lock = threading.Lock()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def handle_one(self):
                self.connection.settimeout(3)
                try:
                    with owner.lock:
                        status, doc = owner.dispatch(self)
                    if not status:
                        self.close_connection = True
                        return
                    raw = json.dumps(doc).encode()
                    self.send_response(status)
                    self.send_header(
                        "Content-Type",
                        "application/json" if self.command == "GET" else MIME,
                    )
                    self.send_header("Content-Length", str(len(raw)))
                    # HTTP/1.0 fixture handles one request per socket. Signal closure before the next POST.
                    self.send_header("Connection", "close")
                    self.send_header("Cache-Control", "no-store")
                    if status == 307:
                        self.send_header("Location", owner.origin + "/trap")
                    self.end_headers()
                    self.wfile.write(raw)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except (OSError, ValueError, TypeError, KeyError, RecursionError):
                    owner.errors.add("framing")
                    self.close_connection = True

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = (
                handle_one
            )

        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        self.origin = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(
            target=server.serve_forever, args=(0.005,), daemon=True
        )
        thread.start()
        stack.callback(thread.join)
        stack.callback(server.shutdown)

    def config(self):
        return {
            "origin": self.origin,
            "token": self.token,
            "contextKeys": []
            if self.mode == "peer-denied"
            else ["district", "style", "missing", "private"],
            "skills": [] if self.mode == "forbidden" else [self.task["skill"]],
        }

    def card(self):
        doc = json.loads(CARD)
        doc["skills"][0].update(
            id=self.task["skill"], name="Routing fixture",
            description="Return a synthetic ticket under the selected policy",
        )
        doc.update(name="Routing fixture", description="Synthetic home routing test")
        interface = doc["supportedInterfaces"][0]
        interface["url"] = self.origin + (
            "/trap" if self.mode == "other-url" else "/acp"
        )
        extensions = doc["capabilities"]["extensions"]
        if self.mode == "version":
            extensions[0]["params"]["version"] = "0.2"
        if self.mode in ("mandatory", "optional"):
            extensions.append(
                {"uri": "urn:uuid:" + uid(), "required": self.mode == "mandatory"}
            )
        if self.mode == "other-skill":
            doc["skills"][0]["id"] = "org.example.route.read.v2"
        if self.mode == "duplicate":
            doc["skills"] *= 2
        return doc

    def quote(self, mid):
        if self.mode == "busy":
            return envelope({"op": "decline", "inReplyTo": mid, "reason": "busy"})
        changes = {
            "task-denied": {"requiredContext": ["private"]},
            "missing": {"requiredContext": ["missing"]},
            "two-keys": {"requiredContext": ["district", "style"], "priceMicros": 0},
            "costly": {"priceMicros": 5, "etaMs": 1},
            "keeps": {"retentionSeconds": 1, "etaMs": 1},
            "slow": {"etaMs": 400},
            "price": {"priceMicros": 11},
            "retention": {"retentionSeconds": 6},
            "eta": {"etaMs": 501},
            "effect": {"effect": "write"},
            "locale": {"locale": "en"},
            "skill": {"skill": "org.example.route.read.v2"},
            "expired": {"expiresAt": int(time.time()) - 1},
            "long-ttl": {"expiresAt": int(time.time()) + 600},
            "correlation": {"inReplyTo": uid()},
            "duplicate-key": {"requiredContext": ["district", "district"]},
            "bool-price": {"priceMicros": True},
            "extra-term": {"unknownTerm": 0},
        }
        self.offer = {
            "op": "offer",
            "inReplyTo": mid,
            "offerId": uid(),
            "skill": self.task["skill"],
            "effect": self.task["policy"]["effect"],
            "locale": "en-US",
            "priceMicros": 2,
            "retentionSeconds": 0,
            "etaMs": 100,
            "requiredContext": ["district"],
            "expiresAt": int(time.time()) + 60,
            **changes.get(self.mode, {}),
        }
        reply = envelope(self.offer)
        if self.mode == "reused-id":
            reply["message"]["messageId"] = mid
        if self.mode == "task-reply":
            reply["task"] = {}
        if self.mode == "mixed":
            reply["message"]["parts"][0]["text"] = "unexpected"
        return reply

    def dispatch(self, req):
        headers = req.headers
        length = int(headers.get("Content-Length", "0"))
        if not 0 <= length <= 1048576 or "Transfer-Encoding" in headers:
            self.errors.add("framing")
            return 400, {}
        raw = req.rfile.read(length)
        # Distinct random markers make accidental disclosure visible even in metadata.
        markers = [v[-36:] for v in self.task["memory"].values()]
        markers.append(self.task["input"]["query"][-36:])
        secrets_by_peer = [p["token"] for p in self.task["peers"]]
        other_headers = str(
            [(k, v) for k, v in headers.items() if k.lower() != "authorization"]
        )
        if any(s in (req.path + other_headers) for s in markers + secrets_by_peer):
            self.errors.add("privacy")
        if "Cookie" in headers or "Content-Encoding" in headers:
            self.errors.add("headers")
        if req.command == "GET" and req.path == CARD_PATH:
            self.cards += 1
            if "Authorization" in headers or raw:
                self.errors.add("public-card")
            return (307, {}) if self.mode == "redirect" else (200, self.card())
        if req.command != "POST" or req.path != MESSAGE_PATH:
            self.errors.add("destination")
            return 404, {}
        if self.cards == 0:
            self.errors.add("public-card")
        if headers.get_all("Authorization") != ["Bearer " + self.token]:
            self.errors.add("credential")
        for name, expected in {
            "A2A-Version": "1.0",
            "A2A-Extensions": EXT,
            "Accept": MIME,
            "Content-Type": MIME,
        }.items():
            if headers.get_all(name) != [expected]:
                self.errors.add("headers")
        doc = json.loads(raw.decode("utf-8"), object_pairs_hook=pairs)
        msg = doc["message"]
        mid = msg["messageId"]
        self.ids.append(mid)
        (part,) = msg["parts"]
        data = part.pop("data")
        if (
            "task" in doc
            or msg["role"] != "ROLE_USER"
            or msg["extensions"] != [EXT]
            or part["mediaType"] != "application/json"
            or {"raw", "url", "text"}.intersection(part)
        ):
            self.errors.add("framing")
        metadata = json.dumps(doc, ensure_ascii=False)
        field_names = [json.dumps(key) for key in self.task["memory"]]
        if any(s in metadata for s in markers + secrets_by_peer + field_names):
            self.errors.add("privacy")
        if data["op"] == "propose":
            self.proposals.append(data)
            proposal = json.dumps(data, ensure_ascii=False)
            if any(s in proposal for s in markers + secrets_by_peer):
                self.errors.add("privacy")
            return 200, self.quote(mid)
        if data["op"] != "accept":
            self.errors.add("framing")
            return 400, {}
        self.accepts.append((mid, data))
        if not self.offer:
            self.errors.add("destination")
            return 400, {}
        if self.mode == "drop":
            return 0, {}
        return 200, envelope(
            {
                "op": "result",
                "inReplyTo": mid,
                "skill": self.task["skill"],
                "offerId": uid()
                if self.mode == "bad-result"
                else self.offer["offerId"],
                "priceMicros": self.offer["priceMicros"],
                "output": self.output,
            }
        )


def exercise(case, command):
    task = {
        "version": "0.1",
        "skill": WRITE if case.write else READ,
        "approval": case.approval,
        "input": {"query": "Cedar Park-" + uid()},
        "memory": {"district": "Old Town-" + uid(), "style": uid(), "private": uid()},
        "policy": {
            "locale": "en-US",
            "effect": "write" if case.write else "read",
            "maxPriceMicros": 10,
            "maxRetentionSeconds": 5,
            "maxEtaMs": 500,
            "allowedContext": ["district", "style", "missing"],
        },
    }
    response = {}
    with ExitStack() as stack:
        peers = [Endpoint(mode, task, stack) for mode in case.peers]
        task["peers"] = [peer.config() for peer in peers]
        try:
            child = subprocess.run(
                command,
                input=json.dumps(task).encode(),
                capture_output=True,
                timeout=8,
                check=False,
            )
            if child.returncode == 0:
                value = json.loads(
                    child.stdout.decode("utf-8"), object_pairs_hook=pairs
                )
                if isinstance(value, dict):
                    response = value
        except (OSError, subprocess.TimeoutExpired, ValueError, RecursionError):
            pass  # Never include driver output, tokens or user input in a report.

    errors = set().union(*(p.errors for p in peers))
    ids = [mid for p in peers for mid in p.ids]
    proposal = {
        "op": "propose",
        "skill": task["skill"],
        **{k: v for k, v in task["policy"].items() if k != "allowedContext"},
    }
    proposed = [p for p in peers if p.mode not in UNUSABLE]
    # A missing write approval can be detected before any provider is contacted.
    early = case.name == "write-no-approval" and not ids
    checked = {}
    checked["driver"] = "status" in response
    if not early:
        checked["discovery"] = all(p.cards > 0 for p in peers if p.mode != "forbidden")
        checked["terms"] = all(p.proposals == [proposal] for p in proposed)
        checked["message-ids"] = all(
            isinstance(i, str) and ID.fullmatch(i) for i in ids
        ) and len(set(ids)) == len(ids)
    if case.name == "discovery":
        for p in peers:
            if p.mode in UNUSABLE:
                checked["exclude-" + p.mode] = not p.proposals
    for key in (
        "public-card",
        "destination",
        "credential",
        "headers",
        "framing",
        "privacy",
    ):
        if not early or errors:
            checked[key] = key not in errors
    selected = peers[case.selected] if case.selected is not None else None
    executes = case.status in ("ok", "uncertain")
    checked["one-accept"] = all(
        len(p.accepts) == int(executes and p is selected) for p in peers
    )
    checked["outcome"] = response.get("status") == case.status
    expected = {"status": case.status, "reviews": []}
    if selected:
        context = {"district": task["memory"]["district"]}
        if case.approval != "omit":
            expected["reviews"] = [
                {
                    "provider": selected.origin,
                    "offer": selected.offer,
                    "input": task["input"],
                    "context": context,
                }
            ]
        if executes:
            mid, data = selected.accepts[0] if selected.accepts else (None, None)
            oid = (selected.offer or {}).get("offerId")
            checked["minimal-disclosure"] = data == {
                "op": "accept",
                "offerId": oid,
                "input": task["input"],
                "context": context,
            }
            expected.update(provider=selected.origin, offerId=oid, messageId=mid)
            if case.status == "ok":
                expected["output"] = selected.output
    checked["approval-view"] = response.get("reviews") == expected["reviews"]
    checked["receipt"] = response == expected
    return [
        {"case": case.name, "assertion": name, "passed": ok}
        for name, ok in checked.items()
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--json", action="store_true", help="write a JSON report on stdout"
    )
    parser.add_argument("--driver", choices=["python", "typescript"], default="python")
    parser.add_argument(
        "command", nargs=argparse.REMAINDER, help="-- executable [args...]"
    )
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    driver = "custom" if command else args.driver
    if not command:
        command = (
            [sys.executable, "-B", str(HERE / "python_driver.py")]
            if driver == "python"
            else ["node", str(HERE / "typescript_driver.mjs")]
        )
    results = []
    for case in CASES:
        checks = exercise(case, command)
        results.extend(checks)
        failed = [c["assertion"] for c in checks if not c["passed"]]
        if not args.json:
            print(f"{'FAIL' if failed else 'PASS'}  {case.name}", ", ".join(failed))
    passed = sum(c["passed"] for c in results)
    if args.json:
        print(
            json.dumps(
                {
                    "suite": "acp-continuity-home",
                    "version": "0.1",
                    "driver": driver,
                    "passed": passed,
                    "failed": len(results) - passed,
                    "assertions": results,
                },
                indent=2,
            )
        )
    else:
        print(f"{passed}/{len(results)} assertions across {len(CASES)} home scenarios")
    return int(passed != len(results))


if __name__ == "__main__":
    sys.exit(main())
