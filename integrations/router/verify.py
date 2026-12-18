"""Two independent official MCP clients on loopback, without vendor accounts."""

import asyncio
import json
import sys
from contextlib import asynccontextmanager
from pathlib import Path

try:
    import httpx2 as httpx
except ImportError:
    import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client


@asynccontextmanager
async def connected(config, role):
    path = "/mcp" if role == "home" else "/receiver/mcp"
    url = "http://" + config["address"] + path
    headers = {"Authorization": "Bearer " + config[role]}
    async with httpx.AsyncClient(headers=headers, trust_env=False) as client:
        async with streamable_http_client(url, http_client=client) as streams:
            async with ClientSession(*streams[:2]) as session:
                await session.initialize()
                listing = await session.list_tools()
                expected = {
                    "home": {"acp_threads_search", "acp_result", "acp_discover", "acp_request"},
                    "receiver": {"acp_claim", "acp_complete", "acp_revision", "acp_report"},
                }
                assert {tool.name for tool in listing.tools} == expected[role]

                async def call(name, **args):
                    result = await session.call_tool(name, args)
                    return json.loads(result.content[0].text)

                yield call


async def round_trip(home, receiver, subject, named):
    async def ask():
        args = {"subject": subject}
        if named:
            args["provider"] = "뮤즈"
        result = await home("acp_threads_search", **args)
        job = result["job"]
        while result["status"] == "pending":
            await asyncio.sleep(0.05)
            result = await home("acp_result", job=job)
        assert result["status"] == "completed" and result["job"] == job
        return job, result["answer"]

    async def respond():
        while True:
            item = await receiver("acp_claim")
            if item.get("status") != "empty":
                break
            await asyncio.sleep(0.05)
        assert item["capability"] == "threads.search" and item["subject"] == subject
        assert set(item) == {"capability", "job", "subject", "expires"}
        answer = "https://www.threads.com/" + subject + "/post/fixture01 Synthetic example"
        saved = await receiver("acp_complete", job=item["job"], answer=answer)
        assert saved["status"] == "completed"
        return item["job"], answer

    received, sent = await asyncio.gather(ask(), respond())
    assert received == sent


async def observed_read(config, home, receiver):
    async def owner(op, **data):
        headers = {"Authorization": "Bearer " + config["owner"]}
        async with httpx.AsyncClient(headers=headers, trust_env=False) as client:
            response = await client.post("http://" + config["address"] + "/owner",
                                         json=dict(provider="muse", op=op, **data))
            response.raise_for_status()
            return response.json()

    pair = dict(connector="index", action="lookup")
    declaration = dict(**pair, state="connected", effect="read")
    receipt = await receiver("acp_report", revision=3, tools=[declaration])
    assert not (await home("acp_discover"))["tools"]
    assert (await owner("listObserved", revision=receipt["revision"], **pair))["status"] == "listed"
    tool, = (await home("acp_discover"))["tools"]
    result = await home("acp_request", tool=tool["name"], subject="sample")
    assert result["status"] == "approval_required"
    assert (await receiver("acp_claim"))["status"] == "empty"
    pending, = (await owner("inspect"))["requests"]
    assert pending["subject"] == "sample" and pending["job"] == result["job"]
    await owner("approve", key=pending["key"], job=pending["job"])
    work = await receiver("acp_claim")
    assert work["personal"]["action"] == pair["action"]
    assert work["personal"]["source"] == "observed"
    await receiver("acp_complete", job=work["job"], answer="Example")
    assert (await home("acp_result", job=result["job"]))["answer"] == "Example"
    assert (await home("acp_result", job=result["job"]))["status"] == "expired"


async def main():
    child = await asyncio.create_subprocess_exec(
        "node", str(Path(__file__).with_name("loopback.mjs")),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
    )
    try:
        async with asyncio.timeout(20):
            config = json.loads(await child.stdout.readline())
            async with connected(config, "home") as home, connected(config, "receiver") as receiver:
                assert await receiver("acp_revision") == {"revision": 0}
                entry = dict(connector="docs", action="list", effect="read", state="available")
                for rev, tools in enumerate(([entry], [entry], [])):
                    state = await receiver("acp_report", revision=rev, tools=tools)
                    assert state["revision"] == rev + 1 and state["count"] == len(tools)
                    assert state["changed"] == (rev != 1)
                assert (await receiver("acp_report", revision=1, tools=[entry]))["status"] == "conflict"
                await observed_read(config, home, receiver)
                await round_trip(home, receiver, "@example_a", True)
                await round_trip(home, receiver, "@example_b", False)
                refused = await home("acp_threads_search", subject="@example_c", provider="other")
                assert refused["status"] == "unavailable"
                assert await receiver("acp_claim") == {"status": "empty"}
    finally:
        child.stdin.close()
        await child.wait()
    assert child.returncode == 0
    print("PASS  two MCP clients · approved observed read · named and automatic routes · no fallback · synthetic replies")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without optimization so verification assertions are active.")
    asyncio.run(main())
