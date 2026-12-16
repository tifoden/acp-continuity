# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["google-adk==2.16.1","a2a-sdk[http-server]==1.4.1","httpx==0.29.0"]
# ///
"""Observe extension activation in RemoteA2aAgent with a mock HTTP transport."""

import asyncio
import json
import sys
from pathlib import Path

import httpx
from a2a.client import ClientConfig, ClientFactory
from a2a.extensions.common import HTTP_EXTENSION_HEADER
from a2a.types import AgentCard, SendMessageRequest
from google.adk.a2a.agent.config import A2aRemoteAgentConfig, RequestInterceptor
from google.adk.agents.invocation_context import InvocationContext
from google.adk.agents.remote_a2a_agent import RemoteA2aAgent
from google.adk.sessions import InMemorySessionService
from google.protobuf.json_format import Parse

FIXTURES = Path(__file__).resolve().parents[2] / "spec" / "fixtures"


def read(name):
    return (FIXTURES / (name + ".json")).read_text(encoding="utf-8")


ADK_URI = "https://google.github.io/adk-docs/a2a/a2a-extension/"


def check(ok, description):
    if not ok:
        raise RuntimeError(description)


async def observe(legacy, placement):
    card = Parse(read("card"), AgentCard())
    message = Parse(read("propose"), SendMessageRequest()).message
    uri = message.extensions[0]
    trace = []
    calls = []

    async def intercept(ctx, request, parameters):
        request.extensions.append(uri)
        call = parameters.client_call_context
        if placement == "state":
            call.state["http_kwargs"] = {"headers": {HTTP_EXTENSION_HEADER: uri}}
        else:
            call.service_parameters = {
                **(call.service_parameters or {}),
                HTTP_EXTENSION_HEADER: uri,
            }
        calls.append(call)
        return request, parameters

    def capture(request):
        trace.append(request)
        reply = json.loads(read("decline"))
        reply["message"]["parts"][0]["data"]["inReplyTo"] = json.loads(request.content)[
            "message"
        ]["messageId"]
        return httpx.Response(
            200, json=reply, headers={"Content-Type": "application/a2a+json"}
        )

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(capture), trust_env=False
    ) as http:
        client = ClientFactory(
            ClientConfig(
                httpx_client=http,
                streaming=False,
                supported_protocol_bindings=["HTTP+JSON"],
            )
        )
        config = A2aRemoteAgentConfig(
            request_interceptors=[RequestInterceptor(before_request=intercept)]
        )
        agent = RemoteA2aAgent(
            name="lookup",
            agent_card=card,
            config=config,
            a2a_client_factory=client,
            use_legacy=legacy,
            context_builder=lambda *_: (list(message.parts), None),
        )
        sessions = InMemorySessionService()
        session = await sessions.create_session(app_name="demo", user_id="test")
        ctx = InvocationContext(
            session_service=sessions,
            session=session,
            invocation_id="probe",
            agent=agent,
        )
        events = [event async for event in agent.run_async(ctx)]
    check(
        len(calls) == len(trace) == len(events) == 1 and not events[0].error_message,
        "expected one intercept, one HTTP request and one event",
    )
    request = trace[0]
    check(
        request.method == "POST"
        and str(request.url) == "https://provider.example/acp/message:send",
        "wrong request destination",
    )
    check(
        "Authorization" not in request.headers and "Cookie" not in request.headers,
        "unexpected credentials",
    )
    state_headers = calls[0].state.get("http_kwargs", {}).get("headers", {})
    state_uris = (
        state_headers.get(HTTP_EXTENSION_HEADER, "").split(",")
        if HTTP_EXTENSION_HEADER in state_headers
        else []
    )
    expected_state = ([uri] if placement == "state" else []) + (
        [] if legacy else [ADK_URI]
    )
    check(state_uris == expected_state, "interceptor state changed")
    actual = request.headers.get_list("A2A-Extensions", split_commas=True)
    check(
        actual == ([uri] if placement == "service_parameters" else []),
        "prepared HTTP extension header changed",
    )
    body = json.loads(request.content)["message"]
    check(
        body["extensions"] == [uri]
        and body["parts"] == json.loads(read("propose"))["message"]["parts"],
        "unexpected message content",
    )
    return len(state_uris), len(actual), len(body["extensions"])


async def main():
    print("use_legacy  header source       state  HTTP  message")
    for legacy in (True, False):
        for placement in ("state", "service_parameters"):
            state, http, message = await observe(legacy, placement)
            print(f"{legacy!s:<12}{placement:<20}{state:>5}{http:>6}{message:>9}")
    print("PASS  4 prepared requests matched the pinned observations")


if __name__ == "__main__":

    def block(event, args):
        if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
            raise RuntimeError("Network disabled")

    sys.addaudithook(block)
    asyncio.run(main())
