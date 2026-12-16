"""Synthetic negative controls and a two-specialist exchange, separate from the baseline kit."""

from __future__ import annotations

import json
import os
import secrets
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import conformance as probe
from acp_continuity import (
    NoMatch,
    current_call,
    Peer,
    Policy,
    Provider,
    Router,
    Skill,
    serve,
    transport,
    wire,
)
from acp_continuity.answer import ANSWER, answer_skill, ask


def check(ok, label):
    if not ok:
        raise RuntimeError(label)


def count(log):
    # pread leaves the provider's log offset untouched. Expect an exact sequence.
    lines = os.pread(log.fileno(), 65536, 0).decode().splitlines()
    check(
        lines == [f"executions={i + 1}" for i in range(len(lines))],
        "Unexpected provider counter",
    )
    return len(lines)


def peer(origin, token, skill=ANSWER, keys=("regionHint", "brief")):
    return {
        "origin": origin,
        "token": token,
        "skills": [skill],
        "contextKeys": list(keys),
    }


def invoke(command, peers, data, memory, allowed=(), approval="omit"):
    task = {
        "version": "0.1",
        "peers": peers,
        "skill": peers[0]["skills"][0],
        "policy": {
            "locale": "en",
            "effect": "read",
            "maxPriceMicros": 0,
            "maxRetentionSeconds": 0,
            "maxEtaMs": 30000,
            "allowedContext": list(allowed),
        },
        "input": data,
        "memory": memory,
        "approval": approval,
    }
    child = subprocess.run(
        command,
        input=json.dumps(task),
        text=True,
        capture_output=True,
        check=True,
        timeout=9,
    )
    return json.loads(child.stdout)


def specialists(command, origin, token, log, name):
    competitor = secrets.token_urlsafe()
    question = "Café walk " + secrets.token_hex(16)
    memory = {
        "regionHint": "서촌 🌿 " + secrets.token_hex(8),
        "brief": secrets.token_hex(16),
        "private": secrets.token_hex(16),
    }
    extra = ("regionHint", "brief")
    calls, observations = [], []
    provider = Provider(
        "Extra fields",
        [
            answer_skill(
                lambda q, ctx: calls.append(1) or {"text": "unexpected", "sources": []},
                required_context=extra,
                eta_ms=1,
            )
        ],
        {competitor: "fixture"},
    )
    respond = transport.respond

    def record(*args):
        _, _, method, path, headers, raw = args
        body = json.loads(raw) if raw else {}
        operation = probe.payload(body) if body else {}
        markers = [question, *memory.values(), token]
        traffic = json.dumps([path, headers, body], ensure_ascii=False)
        observations.append(
            (method, operation.get("op"), any(v in traffic for v in markers))
        )
        return respond(*args)

    start = count(log)
    with serve(provider) as other, patch.object(transport, "respond", record):
        peers = [peer(other, competitor), peer(origin, token)]
        for client in (name, "python-sdk"):
            for allowed in ((), extra):
                before = count(log)
                if client == name:
                    reply = invoke(
                        command, peers, {"question": question}, memory, allowed
                    )
                    status = reply["status"]
                    if status == "ok":
                        destination, output = reply["provider"], reply["output"]
                else:
                    router = Router(
                        [
                            Peer(d["origin"], d["token"], (ANSWER,), extra)
                            for d in peers
                        ],
                        allow_loopback=True,
                        timeout=3,
                    )
                    try:
                        result = ask(
                            router,
                            question,
                            memory=memory,
                            policy=Policy(allowed_context=allowed),
                        )
                        destination, output, status = (
                            result.provider,
                            result.output,
                            "ok",
                        )
                    except NoMatch:
                        status = "no-route"
                if allowed:
                    check(
                        status == "ok" and destination == origin,
                        "Unexpected specialist",
                    )
                    check(
                        memory["regionHint"] in output["text"]
                        and output["sources"] == [],
                        "Regional answer missing",
                    )
                    check(count(log) == before + 1, "Expected one authorized execution")
                else:
                    check(
                        status == "no-route" and count(log) == before,
                        "Missing disclosure grant",
                    )
    check(
        observations == [("GET", None, False), ("POST", "propose", False)] * 4
        and not calls,
        "Unexpected competitor traffic",
    )
    return {
        "homes": [name, "python-sdk"],
        "withheld": 2,
        "authorized": 2,
        "competitorProposals": 4,
        "competitorAccepts": 0,
        "competitorMarkerHits": 0,
        "competitorExecutions": 0,
        "selectedExecutions": count(log) - start,
    }


def simultaneous(origin, token, log):
    proposal = wire.envelope(Policy().propose(probe.SKILL))
    offer = transport.request(origin, 3, wire.encode(proposal), token)
    _, terms = wire.unpack(offer, reply_to=proposal["message"]["messageId"])
    before = count(log)
    n = 16
    gate = threading.Barrier(n, timeout=5)

    def redeem(i):
        import http.client
        from urllib.parse import urlsplit

        request = wire.envelope(
            {
                "op": "accept",
                "offerId": terms["offerId"],
                "input": {"query": str(i)},
                "context": {},
            }
        )
        conn = http.client.HTTPConnection(urlsplit(origin).netloc, timeout=5)
        try:
            gate.wait()
            conn.request(
                "POST",
                wire.SEND,
                wire.encode(request),
                {
                    "Authorization": "Bearer " + token,
                    "A2A-Version": "1.0",
                    "A2A-Extensions": wire.EXT,
                    "Content-Type": wire.MIME,
                    "Accept": wire.MIME,
                },
            )
            response = conn.getresponse()
            doc = wire.decode(response.read(wire.LIMIT + 1))
            if response.status == 200:
                _, data = wire.unpack(doc, reply_to=request["message"]["messageId"])
                check(
                    data["op"] == "result"
                    and data["output"] == {"value": str(i)}
                    and data["offerId"] == terms["offerId"],
                    "Mismatched race winner",
                )
            else:
                check(doc["error"]["code"] == 404, "Incorrect rejection")
            return response.status
        finally:
            conn.close()

    with ThreadPoolExecutor(max_workers=n) as pool:
        codes = list(pool.map(redeem, range(n)))
    check(
        sorted(codes) == [200] + [404] * (n - 1) and count(log) == before + 1,
        "Concurrent consumption",
    )
    return {
        "submissions": n,
        "success": codes.count(200),
        "unavailable": codes.count(404),
        "executions": count(log) - before,
    }


def guards(command, *, typed=True):
    # These local servers deliberately return shape-valid envelopes with invalid skill results.
    token = secrets.token_urlsafe()
    hits = []

    def wrong(data, context):
        hits.append(current_call())
        return {"value": "wrong"}

    invalid = Provider(
        "Invalid",
        [Skill(probe.SKILL, "Lookup", wrong), Skill(ANSWER, "Answer", wrong)],
        {token: "test"},
    )
    rows = {}
    requests = []
    respond = transport.respond

    def observe(*args):
        requests.append(args[2])
        return respond(*args)

    with (
        serve(invalid) as left,
        serve(invalid) as right,
        patch.object(transport, "respond", observe),
    ):
        cases = [(probe.SKILL, {"query": "expected"})]
        if typed:
            cases.append((ANSWER, {"question": "Q"}))
        for skill, data in cases:
            before = len(hits)
            response = invoke(command, [peer(left, token, skill, ())], data, {})
            check(len(hits) == before + 1, "Contract fixture execution count")
            check(
                response
                == {
                    "status": "uncertain",
                    "provider": left,
                    "offerId": hits[-1].offer_id,
                    "messageId": hits[-1].message_id,
                    "reviews": [],
                },
                "A wrong skill response must preserve the original acceptance identifiers",
            )
            rows["badAnswer" if skill == ANSWER else "badLookup"] = response["status"]
        for field, peers in [
            (
                "duplicateCredential",
                [peer(o, token, probe.SKILL, ()) for o in (left, right)],
            ),
            (
                "duplicateOrigin",
                [
                    peer(left, t, probe.SKILL, ())
                    for t in (token, secrets.token_urlsafe())
                ],
            ),
        ]:
            requests.clear()
            before = len(hits)
            response = invoke(command, peers, {"query": "expected"}, {})
            check(
                not requests and len(hits) == before,
                "Invalid peers reached the network",
            )
            check(
                response == {"status": "no-route", "reviews": []},
                "Unexpected local refusal",
            )
            rows[field] = response["status"]
            rows[field + "Requests"] = len(requests)
    return rows
