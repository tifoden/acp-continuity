#!/usr/bin/env python3
"""Run the official A2A client against a disposable ACP Continuity provider."""

from __future__ import annotations

import asyncio
import json
import secrets
import sys
import time
from pathlib import Path
from uuid import uuid4

import httpx
from a2a.client import A2ACardResolver, ClientCallContext, ClientConfig, ClientFactory
from a2a.client.service_parameters import ServiceParametersFactory, with_a2a_extensions
from a2a.types import AgentCard, SendMessageRequest, SendMessageResponse
from google.protobuf.json_format import MessageToDict, Parse, ParseDict

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import Provider, Skill, serve

EXT = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
SKILL = "org.example.district.combine.v1"
MIME = "application/a2a+json"


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


async def exchange(client, context, data):
    mid = str(uuid4())
    request = ParseDict(
        {
            "message": {
                "messageId": mid,
                "role": "ROLE_USER",
                "extensions": [EXT],
                "parts": [{"mediaType": "application/json", "data": data}],
            }
        },
        SendMessageRequest(),
    )
    events = [event async for event in client.send_message(request, context=context)]
    check(
        len(events) == 1 and events[0].HasField("message"),
        "expected one direct message",
    )
    message = MessageToDict(events[0].message)
    check(
        message["role"] == "ROLE_AGENT" and message["extensions"] == [EXT],
        "unexpected message role or extension",
    )
    (part,) = message["parts"]
    check(part["mediaType"] == "application/json", "unexpected data part")
    reply = part["data"]
    check(
        reply["inReplyTo"] == mid and message["messageId"] != mid, "wrong correlation"
    )
    return reply


async def probe(origin, token):
    trace = []

    async def check_request(request):
        if request.method == "GET":
            check(
                str(request.url) == origin + "/.well-known/agent-card.json"
                and "Authorization" not in request.headers,
                "unexpected discovery request",
            )
            trace.append("card")
        else:
            check(
                request.method == "POST"
                and str(request.url) == origin + "/acp/message:send",
                "unexpected destination",
            )
            Parse(request.content, SendMessageRequest())
            data = json.loads(request.content)["message"]["parts"][0]["data"]
            if data["op"] == "propose":
                check(
                    type(data["maxPriceMicros"]) is float,
                    "probe no longer exercises protobuf's integral doubles",
                )
            trace.append(data["op"])

    async def check_response(response):
        response.raise_for_status()
        card = response.request.method == "GET"
        # Also validate the literal bytes strictly, independent of the SDK's
        # forward-compatible parsing of unknown fields.
        Parse(await response.aread(), AgentCard() if card else SendMessageResponse())

    hooks = {"request": [check_request], "response": [check_response]}
    async with httpx.AsyncClient(
        timeout=5, trust_env=False, follow_redirects=False, event_hooks=hooks
    ) as http:
        card = await A2ACardResolver(http, origin).get_agent_card()
        (interface,) = card.supported_interfaces
        check(
            interface.url == origin + "/acp"
            and interface.protocol_binding == "HTTP+JSON"
            and interface.protocol_version == "1.0",
            "wrong interface",
        )
        (ext,) = card.capabilities.extensions
        check(
            ext.uri == EXT and ext.required and ext.params["version"] == "0.1",
            "unsupported extension",
        )
        check([s.id for s in card.skills] == [SKILL], "unexpected skill")
        check(
            card.security_schemes["access"].http_auth_security_scheme.scheme.lower()
            == "bearer",
            "expected bearer authentication",
        )

        config = ClientConfig(
            httpx_client=http,
            streaming=False,
            supported_protocol_bindings=["HTTP+JSON"],
        )
        headers = ServiceParametersFactory.create([with_a2a_extensions([EXT])])
        headers.update(
            {
                "Authorization": "Bearer " + token,
                "Content-Type": MIME,
                "Accept": MIME,
                "A2A-Version": "1.0",
            }
        )
        context = ClientCallContext(service_parameters=headers)
        terms = {
            "op": "propose",
            "skill": SKILL,
            "locale": "en-US",
            "effect": "read",
            "maxPriceMicros": 0,
            "maxRetentionSeconds": 0,
            "maxEtaMs": 30000,
        }
        async with ClientFactory(config).create(card) as client:
            decline = await exchange(client, context, {**terms, "maxEtaMs": 0})
            check(
                decline["op"] == "decline" and decline["reason"] == "latency",
                "unexpected decline",
            )
            offer = await exchange(client, context, terms)
            check(
                offer["op"] == "offer"
                and offer["requiredContext"] == ["district"]
                and all(offer[k] == terms[k] for k in ("skill", "locale", "effect"))
                and offer["priceMicros"] == offer["retentionSeconds"] == 0
                and 0 <= offer["etaMs"] <= terms["maxEtaMs"]
                and time.time() < offer["expiresAt"] <= time.time() + 120,
                "bad terms",
            )
            result = await exchange(
                client,
                context,
                {
                    "op": "accept",
                    "offerId": offer["offerId"],
                    "input": {"query": "Cedar Park"},
                    "context": {"district": "Old Town"},
                },
            )
            check(
                result["op"] == "result"
                and result["output"] == {"value": "Old Town Cedar Park"}
                and all(
                    result[k] == offer[k] for k in ("skill", "priceMicros", "offerId")
                ),
                "result mismatch",
            )
    check(trace == ["card", "propose", "propose", "accept"], "wrong request sequence")


def main():
    token = secrets.token_urlsafe(32)
    skill = Skill(
        id=SKILL,
        description="Offline lookup",
        locales=("en-US",),
        required_context=("district",),
        handler=lambda data, ctx: {"value": ctx["district"] + " " + data["query"]},
    )
    with serve(
        Provider(name="Loopback", skills=[skill], tokens={token: "fixture"})
    ) as origin:
        asyncio.run(probe(origin, token))
    print("PASS  Official A2A client • HTTP+JSON 1.0 • card, decline, offer, result")


if __name__ == "__main__":
    main()
