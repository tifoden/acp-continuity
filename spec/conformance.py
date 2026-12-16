#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["jsonschema==4.25.1"]
# ///
"""ACP Continuity 0.1 interoperability checks. Use only an isolated test provider."""

from __future__ import annotations

import argparse
import copy
import http.client
import json
import math
import os
import re
import secrets
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent
FIXTURES = ROOT / "fixtures"
EXT = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
SKILL = "org.example.lookup.v1"
MIME = "application/a2a+json"
CAP = 1 << 20
GOLDEN = {
    "card": "Card",
    "propose": "Request",
    "offer": "Reply",
    "decline": "Reply",
    "accept": "Request",
    "result": "Reply",
    "error": "Error",
}


class CheckFailure(Exception):
    pass


def require(ok, problem):
    if not ok:
        raise CheckFailure(problem)


def load_schema():
    schema = json.loads((ROOT / "profile.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    # Retain $defs when selecting a single document direction.
    return {
        name: Draft202012Validator(
            {"$defs": schema["$defs"], "$ref": "#/$defs/" + name}
        )
        for name in set(GOLDEN.values())
    }


def text_file(name):
    return (FIXTURES / f"{name}.json").read_text(encoding="utf-8")


def payload(doc):
    return doc["message"]["parts"][0]["data"]


def check_card(card, origin):
    require(
        any(
            i["protocolBinding"] == "HTTP+JSON"
            and i["protocolVersion"] == "1.0"
            and i["url"] == origin + "/acp"
            for i in card["supportedInterfaces"]
        ),
        "no pinned interface",
    )
    extensions = card["capabilities"]["extensions"]
    require(sum(e["uri"] == EXT for e in extensions) == 1, "ambiguous extension")
    require(
        all(e["uri"] == EXT or e.get("required", False) is False for e in extensions),
        "unsupported required extension",
    )
    ids = [skill["id"] for skill in card["skills"]]
    require(
        len(ids) == len(set(ids)) and SKILL in ids, "missing or ambiguous fixture skill"
    )


def correlated(request, reply):
    mid = request["message"]["messageId"]
    require(
        reply["message"]["messageId"] != mid and payload(reply)["inReplyTo"] == mid,
        "message correlation failed",
    )


def check_offer(proposal, offer, now):
    correlated(proposal, offer)
    p, q = payload(proposal), payload(offer)
    require(q["op"] == "offer", "expected offer")
    require(all(q[k] == p[k] for k in ("skill", "locale", "effect")), "changed terms")
    require(
        q["priceMicros"] <= p["maxPriceMicros"]
        and q["retentionSeconds"] <= p["maxRetentionSeconds"]
        and q["etaMs"] <= p["maxEtaMs"],
        "exceeded budget",
    )
    require(now < q["expiresAt"] <= now + 120, "offer outside validity window")
    require(q["requiredContext"] == [], "fixture requires no context")


def check_accept(offer, acceptance):
    q, a = payload(offer), payload(acceptance)
    require(q["offerId"] == a["offerId"], "accept refers to another offer")
    require(set(q["requiredContext"]) == set(a["context"]), "unapproved context")


def check_result(offer, acceptance, result):
    correlated(acceptance, result)
    q, r = payload(offer), payload(result)
    require(r["op"] == "result", "expected result")
    require(
        all(q[k] == r[k] for k in ("offerId", "skill", "priceMicros")),
        "result does not match offer",
    )
    require(
        r["output"] == {"value": payload(acceptance)["input"]["query"]},
        "fixture output mismatch",
    )


def check_trace(trace):
    check_card(trace["card"], "https://provider.example")
    check_offer(trace["propose"], trace["offer"], 1700000000)
    correlated(trace["propose"], trace["decline"])
    check_accept(trace["offer"], trace["accept"])
    check_result(trace["offer"], trace["accept"], trace["result"])


def replace(doc, pointer, value):
    # The vectors use simple JSON Pointers with existing parents.
    keys = [key.replace("~1", "/").replace("~0", "~") for key in pointer[1:].split("/")]
    for key in keys[:-1]:
        doc = doc[int(key) if isinstance(doc, list) else key]
    doc[int(keys[-1]) if isinstance(doc, list) else keys[-1]] = value


def check_fixtures(validators):
    trace = {name: json.loads(text_file(name)) for name in GOLDEN}
    for name, kind in GOLDEN.items():
        validators[kind].validate(trace[name])
    check_trace(trace)
    vectors = json.loads(text_file("negative"))
    for vector in vectors:
        trial = copy.deepcopy(trace)
        target = vector["fixture"]
        replace(trial[target], vector["pointer"], vector["value"])
        valid = validators[GOLDEN[target]].is_valid(trial[target])
        if vector["check"] == "shape":
            require(not valid, f"accepted invalid shape ({vector['name']})")
        else:
            require(
                vector["check"] == "binding" and valid,
                f"invalid binding test setup ({vector['name']})",
            )
            try:
                check_trace(trial)
            except CheckFailure:
                continue
            raise CheckFailure(f"accepted invalid binding ({vector['name']})")
    print(f"PASS  {len(trace)} golden bodies and {len(vectors)} negative vectors")
    return trace


def parse_body(raw):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), "duplicate member")
        return result

    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    stack = [(doc, 0)]
    while stack:
        value, depth = stack.pop()
        require(depth <= 64, "body nested too deeply")
        if isinstance(value, dict):
            stack.extend((v, depth + 1) for v in value.values())
        elif isinstance(value, list):
            stack.extend((v, depth + 1) for v in value)
        elif isinstance(value, (int, float)):
            require(
                abs(value) <= 9007199254740991 and math.isfinite(value), "unsafe number"
            )
    # Catch unpaired Unicode surrogates in keys and values.
    json.dumps(doc, ensure_ascii=False).encode("utf-8")
    return doc


class Probe:
    """A direct HTTP client. Never inherit a proxy, follow redirects or print a response."""

    def __init__(self, origin, allow_loopback, token, other, validators, trace):
        require(
            re.fullmatch(
                r"https?://(?:[a-z0-9]+(?:[.-][a-z0-9-]+)*|\[::1\])(?::[1-9][0-9]{0,4})?",
                origin,
            ),
            "expected a bare origin, no trailing slash",
        )
        url = urlsplit(origin)
        local = url.hostname in ("127.0.0.1", "::1")
        require(
            url.scheme == "https" or (local and allow_loopback),
            "HTTPS required except explicit loopback",
        )
        try:
            _ = url.port
        except ValueError:
            raise CheckFailure("invalid port") from None
        require(token, "set ACP_TEST_TOKEN")
        for secret in [token] + ([other] if other else []):
            require(
                re.fullmatch(r"[A-Za-z0-9._~+/-]{16,}={0,2}", secret),
                "invalid test token",
            )
        require(token != other, "use distinct test principals")
        self.origin, self.url = origin, url
        self.token, self.other = token, other
        self.validators, self.trace = validators, trace
        self.step = "setup"
        self.requests = 0
        self.steps = []

    def exchange(
        self,
        label,
        body=None,
        *,
        auth=True,
        other=False,
        version="1.0",
        extension=EXT,
        reject=False,
    ):
        self.step = label
        self.steps.append(label)
        card = body is None
        headers = {
            "Accept": "application/json" if card else MIME,
            "A2A-Version": version,
        }
        if not card:
            headers["Content-Type"] = MIME
            if auth:
                headers["Authorization"] = "Bearer " + (
                    self.other if other else self.token
                )
            if extension:
                headers["A2A-Extensions"] = extension
        conn = (
            http.client.HTTPSConnection
            if self.url.scheme == "https"
            else http.client.HTTPConnection
        )
        client = conn(self.url.hostname, self.url.port, timeout=5)
        try:
            if card:
                client.request("GET", "/.well-known/agent-card.json", headers=headers)
            else:
                raw = json.dumps(body, ensure_ascii=False, allow_nan=False).encode(
                    "utf-8"
                )
                client.request("POST", "/acp/message:send", raw, headers)
            response = client.getresponse()
            status = response.status
            mime = response.getheader("Content-Type", "").split(";")[0].strip().lower()
            raw = response.read(CAP + 1)
            require(len(raw) <= CAP, "oversize body")
        finally:
            client.close()
        if reject:
            require(400 <= status < 500, f"expected a client error, got {status}")
            require(auth or status == 401, "expected 401 for missing credentials")
            require(mime in ("application/json", MIME), "invalid error media type")
            kind = "Error"
        else:
            require(status == 200, f"expected 200, got {status}")
            require(
                mime == ("application/json" if card else MIME), "incorrect media type"
            )
            kind = "Card" if card else "Reply"
        doc = parse_body(raw)
        require(self.validators[kind].is_valid(doc), f"invalid {kind} shape")
        if reject:
            require(doc["error"]["code"] == status, "mismatched error code")
        self.requests += 1
        return doc

    def fresh(self, name, **fields):
        body = copy.deepcopy(self.trace[name])
        body["message"]["messageId"] = str(uuid.uuid4())
        payload(body).update(fields)
        return body

    def quote(self, *, other=False, context_test=False):
        proposal = self.fresh("propose")
        label = "context test proposal" if context_test else "proposal"
        offer = self.exchange(label, proposal, other=other)
        check_offer(proposal, offer, int(time.time()))
        require(payload(offer)["etaMs"] == 100, "expected fixture estimate of 100 ms")
        acceptance = self.fresh("accept", offerId=payload(offer)["offerId"])
        check_accept(offer, acceptance)
        return offer, acceptance

    def run(self):
        check_card(self.exchange("discovery"), self.origin)
        self.exchange("unauthenticated", self.fresh("propose"), auth=False, reject=True)
        self.exchange(
            "unsupported version", self.fresh("propose"), version="9.9", reject=True
        )
        self.exchange(
            "missing extension", self.fresh("propose"), extension="", reject=True
        )
        self.exchange("premature input", self.fresh("propose", input={}), reject=True)
        mixed = self.fresh("propose")
        mixed["message"]["parts"][0]["text"] = "invalid"
        self.exchange("mixed part", mixed, reject=True)
        self.exchange(
            "invalid amount", self.fresh("propose", maxEtaMs=True), reject=True
        )

        for reason, change in [
            ("skill", {"skill": "org.example.unavailable.v1"}),
            ("latency", {"maxEtaMs": 0}),
        ]:
            proposal = self.fresh("propose", **change)
            decline = self.exchange("decline " + reason, proposal)
            correlated(proposal, decline)
            require(
                payload(decline).get("reason") == reason, "incorrect decline reason"
            )

        # Also prove the second credential works before counting a denial as isolation.
        _, invalid = self.quote(other=bool(self.other), context_test=True)
        payload(invalid)["context"] = {"unexpected": "fixture"}
        self.exchange("excess context", invalid, other=bool(self.other), reject=True)
        offer, acceptance = self.quote()
        if self.other:
            self.exchange(
                "wrong principal", copy.deepcopy(acceptance), other=True, reject=True
            )
            acceptance["message"]["messageId"] = str(uuid.uuid4())
        require(
            time.time() < payload(offer)["expiresAt"], "offer expired before accept"
        )
        result = self.exchange("accept", acceptance)
        check_result(offer, acceptance, result)
        # Intentional one-shot violation against the read-only fixture only.
        replay = self.fresh("accept", offerId=payload(offer)["offerId"])
        self.exchange("spent offer with fresh message ID", replay, reject=True)
        isolation = "checked" if self.other else "skipped (no second principal)"
        print(f"PASS  {self.requests} HTTP exchanges, account isolation {isolation}")


def run_live(origin, allow_loopback, token, other, validators, trace):
    probe = Probe(origin, allow_loopback, token, other, validators, trace)
    try:
        probe.run()
    except CheckFailure as exc:
        raise CheckFailure(f"{probe.step} — {exc}") from None
    except Exception as exc:  # noqa: BLE001
        # Deliberately avoid exception messages that may include untrusted bytes.
        raise CheckFailure(f"{probe.step} — {type(exc).__name__}") from None


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--json", action="store_true", help="emit a sanitized HTTP test report")
    group = cli.add_mutually_exclusive_group()
    group.add_argument(
        "--reference", action="store_true", help="start the local Python provider"
    )
    group.add_argument(
        "--origin", help="dedicated fixture origin, token from ACP_TEST_TOKEN"
    )
    cli.add_argument(
        "--allow-loopback",
        action="store_true",
        help="permit HTTP on 127.0.0.1 or [::1]",
    )
    args = cli.parse_args()
    if args.json and not (args.reference or args.origin):
        cli.error("--json requires --reference or --origin")
    validators = load_schema()
    if args.json:
        import contextlib
        import io
        with contextlib.redirect_stdout(io.StringIO()):
            trace = check_fixtures(validators)
    else:
        trace = check_fixtures(validators)

    def inspect(origin, loopback, token, other, validators, trace):
        if not args.json:
            return run_live(origin, loopback, token, other, validators, trace)
        probe = Probe(origin, loopback, token, other, validators, trace)
        failed = False
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                probe.run()
        except Exception:
            failed = True  # Never include network data or exceptions in a report.
        rows = [
            {"case": label, "assertion": "exchange", "passed": not failed or n < len(probe.steps) - 1}
            for n, label in enumerate(probe.steps)
        ]
        print(json.dumps({
            "suite": "acp-continuity-provider", "version": "0.1",
            "driver": "python" if args.reference else "custom",
            "passed": sum(r["passed"] for r in rows), "failed": int(failed),
            "assertions": rows,
        }, indent=2))
        if failed:
            raise SystemExit(1)
    if args.reference:
        # Only the local launcher imports the provider under test.
        sys.path.insert(0, str(ROOT.parent / "src"))
        from acp_continuity import Provider, Skill, serve

        token, other = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        skill = Skill(
            id=SKILL,
            description="Test lookup",
            handler=lambda data, context: {"value": data["query"]},
        )
        provider = Provider(
            name="Fixture", skills=[skill], tokens={token: "alice", other: "bob"}
        )
        with serve(provider) as origin:
            inspect(origin, True, token, other, validators, trace)
    elif args.origin:
        inspect(
            args.origin,
            args.allow_loopback,
            os.getenv("ACP_TEST_TOKEN"),
            os.getenv("ACP_TEST_OTHER_TOKEN"),
            validators,
            trace,
        )


if __name__ == "__main__":
    try:
        main()
    except CheckFailure as exc:
        sys.exit("FAIL  " + str(exc))
