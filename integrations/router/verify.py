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
                    "home": {"acp_threads_search", "acp_result"},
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
                await round_trip(home, receiver, "@example_a", True)
                await round_trip(home, receiver, "@example_b", False)
                refused = await home("acp_threads_search", subject="@example_c", provider="other")
                assert refused["status"] == "unavailable"
                assert await receiver("acp_claim") == {"status": "empty"}
    finally:
        child.stdin.close()
        await child.wait()
    assert child.returncode == 0
    print("PASS  two MCP clients · self-report sync · named and automatic routes · no fallback · synthetic replies")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without optimization so verification assertions are active.")
    asyncio.run(main())
