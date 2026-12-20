# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["google-adk==2.16.1","a2a-sdk[http-server]==1.4.1","httpx==0.29.0"]
# ///
"""Observe extension activation in RemoteA2aAgent using an actual loopback HTTP receiver."""

import argparse
import asyncio
import json
import platform
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from importlib.metadata import version
from pathlib import Path
from threading import Thread

import httpx
from a2a.client import ClientConfig, ClientFactory
from a2a.client.service_parameters import ServiceParametersFactory, with_a2a_extensions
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


STANDARD = "A2A-Extensions"
PREFIXED = "X-A2A-Extensions"
HOST = "127.0.0.1"


class Receiver(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *_):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "-1"))
        if not 0 < length < 65536:
            self.send_error(400)
            return
        message = json.loads(self.rfile.read(length))["message"]
        captured = {
            "path": self.path,
            "credential": ("Authorization" in self.headers or "Cookie" in self.headers),
            "body_uris": message.get("extensions", []),
            "parts": message["parts"],
        }
        for name in (STANDARD, PREFIXED):
            captured[name] = [
                uri.strip()
                for line in self.headers.get_all(name, [])
                for uri in line.split(",")
            ]
        self.server.trace.append(captured)
        reply = json.loads(read("decline"))
        reply["message"]["parts"][0]["data"]["inReplyTo"] = message["messageId"]
        data = json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/a2a+json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


async def observe(server, legacy, placement, key):
    card = Parse(read("card"), AgentCard())
    message = Parse(read("propose"), SendMessageRequest()).message
    uri = message.extensions[0]
    card.supported_interfaces[0].url = f"http://{HOST}:{server.server_port}/acp"
    trace = server.trace
    trace.clear()
    calls = []

    async def intercept(ctx, request, parameters):
        request.extensions.append(uri)
        call = parameters.client_call_context
        if placement == "helper":
            # Reproduce the independent report in ADK discussion 8724.
            for _ in range(2):
                call.service_parameters = ServiceParametersFactory.create_from(
                    call.service_parameters, [with_a2a_extensions([uri])]
                )
        elif placement == "state":
            call.state["http_kwargs"] = {"headers": {key: uri}}
        else:
            call.service_parameters = {
                **(call.service_parameters or {}),
                key: uri,
            }
        calls.append(call)
        return request, parameters

    async with httpx.AsyncClient(
        timeout=5, trust_env=False, follow_redirects=False
    ) as http:
        client = ClientFactory(
            ClientConfig(
                httpx_client=http,
                streaming=False,
                supported_protocol_bindings=["HTTP+JSON"],
            )
        )
        config = A2aRemoteAgentConfig(
            request_interceptors=None
            if placement == "none"
            else [RequestInterceptor(before_request=intercept)]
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
    check(len(calls) == int(placement != "none"), "unexpected interceptor count")
    check(
        len(trace) == len(events) == 1 and not events[0].error_message,
        "expected one inbound POST and one response event",
    )
    if calls:
        state = calls[0].state.get("http_kwargs", {}).get("headers", {})
        for name in (STANDARD, PREFIXED):
            state_values = state[name].split(",") if name in state else []
            expected = [uri] if placement == "state" and name == key else []
            if name == STANDARD and not legacy:
                expected.append(ADK_URI)
            check(state_values == expected, "interceptor state changed")
    received = trace[0]
    check(
        received["path"] == "/acp/message:send" and not received["credential"],
        "unexpected path or credentials",
    )
    check(
        received["parts"] == json.loads(read("propose"))["message"]["parts"],
        "unexpected proposal",
    )
    check(
        received["body_uris"] == ([uri] if placement != "none" else []),
        "message extensions changed",
    )
    for name in (STANDARD, PREFIXED):
        expected = [uri] if placement in {"service_parameters","helper"} and key == name else []
        check(
            received[name] == expected,
            f"Observed {name}={received[name]!r} for {legacy=} {placement=} {key=}",
        )
    return len(received[STANDARD]), len(received[PREFIXED]), len(received["body_uris"])


async def main(server, repeat):
    print(
        "Python",
        platform.python_version(),
        *(name + "==" + version(name) for name in ["google-adk", "a2a-sdk", "httpx"]),
    )
    check(HTTP_EXTENSION_HEADER == STANDARD, "A2A SDK extension constant changed")
    print("use_legacy  custom path          supplied header    A2A  X-A2A  body")
    total = 0
    for legacy in (True, False):
        for placement in ("none", "state", "service_parameters"):
            for name in ["-"] if placement == "none" else [STANDARD, PREFIXED]:
                for _ in range(repeat):
                    current, old, body = await observe(server, legacy, placement, name)
                    total += 1
                print(
                    f"{legacy!s:<12}{placement:<21}{name:<19}{current:>3}{old:>7}{body:>6}"
                )
        for _ in range(repeat):
            counts = await observe(server, legacy, "helper", STANDARD)
            check(counts == (1, 0, 1), "helper changed")
            total += 1
        print(f"{legacy!s:<12}helper twice         {STANDARD:<19}  1      0     1")
    print(f"PASS  {total} loopback HTTP requests across 12 cases ({repeat} per case)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", type=int, default=1)
    args = parser.parse_args()
    if args.repeat < 1:
        parser.error("repeat must be positive")

    def block(event, args):
        if event == "socket.connect" and args[1][0] != HOST:
            raise RuntimeError("External connections disabled")
        if event == "socket.getaddrinfo" and args[0] not in (HOST, HOST.encode()):
            raise RuntimeError("External lookup disabled")

    sys.addaudithook(block)
    with HTTPServer((HOST, 0), Receiver) as server:
        server.trace = []
        thread = Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )
        thread.start()
        try:
            asyncio.run(main(server, args.repeat))
        finally:
            server.shutdown()
            thread.join()
