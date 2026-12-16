"""Exercise the personal relay through two official MCP clients, without accounts."""

from __future__ import annotations

import asyncio
import secrets
import socket
import tempfile
import uuid
from contextlib import asynccontextmanager, closing
from pathlib import Path

import httpx2
import uvicorn
from mcp import Client, StdioServerParameters
from mcp.client.streamable_http import streamable_http_client

from backend import Backend
from bridge import make_app
from connect import console


def check(ok, detail):
    if not ok:
        raise RuntimeError(detail)


@asynccontextmanager
async def listener(factory):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        server = uvicorn.Server(
            uvicorn.Config(
                factory(port), access_log=False, log_level="error", lifespan="on"
            )
        )
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    check(not task.done(), "Loopback listener did not start")
                    await asyncio.sleep(0.01)
            yield f"http://127.0.0.1:{port}"
        finally:
            server.should_exit = True
            await task


async def call(client, action, **args):
    result = await client.call_tool("acp_" + action, args)
    check(
        not result.is_error and isinstance(result.structured_content, dict),
        "Unexpected MCP failure in " + action,
    )
    return result.structured_content


async def owner(http, path, **args):
    url = "/admin/" + path
    response = await http.post(url, json=args) if args else await http.get(url)
    response.raise_for_status()
    return response.json()


async def exchange(admin, sender, recipient, domain):
    source = await call(sender, "routes")
    destination = await call(recipient, "routes")
    check(source["actor"] != destination["actor"], "Clients share an identity")
    check(
        {"domain": domain, "recipient": destination["actor"]} in source["routes"],
        "Missing domain route",
    )
    x, y = (secrets.randbelow(900000) + 100000 for _ in range(2))
    question = f"What is {x} + {y}?"
    request = {"domain": domain, "question": question, "request_id": str(uuid.uuid4())}
    job = await call(sender, "delegate", **request)
    job_id = job["id"]
    check(
        job["status"] == "pending" and job["recipient"] == destination["actor"],
        "Missing approval gate or unexpected recipient",
    )
    duplicate = await call(sender, "delegate", **request)
    check(duplicate["id"] == job_id, "Duplicate submission created a new job")
    check(
        await call(recipient, "claim") == {"status": "empty"},
        "Question released before owner approval",
    )
    preview = await owner(admin, "result/" + job_id)
    check(
        preview["question"] == question
        and preview["sender"] == source["actor"]
        and preview["recipient"] == destination["actor"]
        and preview["domain"] == domain
        and preview["status"] == "pending",
        "Owner did not see the exact request",
    )
    approved = await owner(admin, "approve", job_id=job_id)
    check(approved["status"] == "queued", "Approval did not queue the job")
    check(
        await call(sender, "claim", job_id=job_id) == {"status": "empty"},
        "Sender could claim another inbox",
    )
    claimed = await call(recipient, "claim", job_id=job_id)
    check(
        claimed["id"] == job_id and claimed["question"] == question,
        "Recipient did not receive the full question",
    )
    check(
        await call(recipient, "claim", job_id=job_id) == {"status": "empty"},
        "A job was delivered twice",
    )
    wrong = await sender.call_tool(
        "acp_complete", {"job_id": job_id, "answer": "wrong principal"}
    )
    check(
        wrong.is_error and wrong.structured_content is None,
        "Sender impersonated the recipient",
    )
    # A deterministic local consumer answers from the actual claim payload.
    words = claimed["question"].rstrip("?").split()
    answer = str(int(words[2]) + int(words[4]))
    await call(recipient, "complete", job_id=job_id, answer=answer)
    reply = await call(sender, "result", job_id=job_id)
    review = await owner(admin, "result/" + job_id)
    for result in [reply, review]:
        check(
            result["id"] == job_id
            and result["status"] == "completed"
            and result["answer"] == str(x + y),
            "Incorrect correlated result",
        )
    return job_id


async def pilot(backend, directory, base, remote):
    backend.profiles(directory, base)
    settings = backend.setup("orca")
    params = StdioServerParameters(command=settings["command"], args=settings["args"])
    async with (
        httpx2.AsyncClient(
            base_url=base,
            trust_env=False,
            headers={"Authorization": "Bearer " + backend.owner, "Origin": base},
        ) as admin,
        httpx2.AsyncClient(
            trust_env=False,
            headers={"Authorization": "Bearer " + backend.tokens["grok"]},
        ) as auth,
        Client(
            streamable_http_client(remote + "/mcp", http_client=auth),
            read_timeout_seconds=10,
        ) as http,
        Client(params, read_timeout_seconds=10) as stdio,
    ):
        before = await owner(admin, "state")
        check(
            before["mode"] == "personal"
            and before["jobs"] == []
            and not any(agent["webhook"] for agent in before["agents"]),
            "Expected a fresh, offline personal relay",
        )
        forward = await exchange(admin, http, stdio, "coding")
        reverse = await exchange(admin, stdio, http, "general")
        pending = await call(
            http,
            "delegate",
            domain="review",
            question="What is 19 + 26?",
            request_id=str(uuid.uuid4()),
        )
        cancelled = await call(http, "cancel", job_id=pending["id"])
        check(cancelled["status"] == "cancelled", "Cancellation failed")
        check(
            await call(stdio, "claim") == {"status": "empty"},
            "Cancelled question released",
        )
        record = await owner(admin, "result/" + pending["id"])
        check(
            "question" not in record and "answer" not in record,
            "Cancelled content retained",
        )
        state = await owner(admin, "state")
        expected = {
            forward: "completed",
            reverse: "completed",
            pending["id"]: "cancelled",
        }
        check(
            len(state["jobs"]) == 3
            and {j["id"]: j["status"] for j in state["jobs"]} == expected,
            "Unexpected jobs or status",
        )
        check(
            all(agent["seen_at"] for agent in state["agents"]),
            "Missing client activity",
        )


async def main():
    with closing(Backend()) as backend, tempfile.TemporaryDirectory() as tmp:
        async with (
            listener(lambda port: console(backend, port)) as base,
            listener(lambda _: make_app(backend)) as remote,
        ):
            await pilot(backend, Path(tmp), base, remote)
    print(
        "PASS  Local MCP HTTP ↔ stdio through ACP • 2 approved replies, 1 cancellation"
    )
    print(
        "PASS  Pending isolation, duplicate IDs, single claim and sender impersonation checks"
    )
    print("Local clients only. No vendor accounts or external webhooks were used.")


if __name__ == "__main__":
    asyncio.run(main())
