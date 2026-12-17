"""Exercise the local console and two public roles without a tunnel or bot account."""

import asyncio
import hashlib
import json
import sys
import threading
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

try:
    import httpx2
    import mcp  # noqa: F401
except ImportError:
    if __name__ == "__main__":
        raise
    raise unittest.SkipTest("ACP Connect requires mcp==2.3.0") from None

sys.path.insert(0, str(Path(__file__).resolve().parent))
import personal_routes
from connect import LIMIT
from personal import Desk, console
from relay import RelayError

LOCAL = "http://127.0.0.1:31772"
HOST = "bridge.example"
PUBLIC = "https://" + HOST
PROJECT = "modelcontextprotocol/python-sdk"
SUBJECT = "@example"
SOURCE = "https://www.instagram.com/p/example/"
TOPICS = (
    "DeepWiki · " + PROJECT + "\nhttps://deepwiki.com/" + PROJECT + "\n- 1 Overview"
)


class Personal(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []
        self.allow = threading.Event()
        self.lookup_started = threading.Event()
        self.link_closed = threading.Event()
        self.public = None

        @contextmanager
        def link(factory):
            self.public = factory(HOST, "/health/offline-fixture")
            try:
                yield PUBLIC, lambda: True
            finally:
                self.link_closed.set()

        async def lookup(subject):
            self.calls.append(subject)
            self.lookup_started.set()
            await asyncio.to_thread(self.allow.wait, 3)
            return TOPICS

        self.desk = Desk(link=link, lookup=lookup, ttl=60)
        self.addCleanup(self.desk.close)
        self.addCleanup(self.allow.set)
        self.owner = self.desk.owner
        self.local = console(self.desk, 31772)

    async def request(
        self, path, data=None, *, key=None, status=200, external=False, headers=()
    ):
        # Both surfaces stay in memory. The relay still uses real loopback ACP.
        app = self.public if external else self.local
        self.assertIsNotNone(app)
        pairs = list(headers)
        if key is not None:
            pairs.append(("Authorization", "Bearer " + key))
        kwargs = {}
        if isinstance(data, bytes):
            kwargs["content"] = data
            if not any(k.lower() == "content-type" for k, _ in pairs):
                pairs.append(("Content-Type", "application/json"))
        elif data is not None:
            kwargs["json"] = data
        async with httpx2.AsyncClient(
            transport=httpx2.ASGITransport(app=app),
            base_url=PUBLIC if external else LOCAL,
            trust_env=False,
        ) as client:
            response = await client.request(
                "GET" if data is None else "POST", path, headers=pairs, **kwargs
            )
        self.assertIn(
            response.status_code,
            status if isinstance(status, tuple) else (status,),
            path,
        )
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.headers["referrer-policy"], "no-referrer")
        self.assertNotIn(self.owner, response.text)
        if response.status_code != 200:
            for text in (PROJECT, SUBJECT, SOURCE, TOPICS):
                self.assertNotIn(text, response.text)
            return
        return response.json()

    async def remote(self, path, data=None, **kwargs):
        return await self.request(path, data, external=True, **kwargs)

    async def admin(self, name, data=None, **kwargs):
        return await self.request("/admin/" + name, data, key=self.owner, **kwargs)

    async def phase(self, name):
        async with asyncio.timeout(4):
            while True:
                state = await self.admin("state")
                if state["phase"] == name:
                    return state
                await asyncio.sleep(0.01)

    async def start(self, domain="social", subject=SUBJECT, mode="link"):
        result = await self.admin(
            "start", {"domain": domain, "subject": subject, "mode": mode}
        )
        self.assertEqual(result, {"ok": True})
        if mode == "local":
            return
        state = await self.phase("ready")
        row = self.desk.current
        self.ask = "/ask/" + row.ask_id
        self.work = "/work/" + row.reply_id
        self.reply = "/reply/" + row.reply_id
        self.assertIn(self.ask, state["home_prompt"])
        self.assertNotIn(row.reply_id, state["home_prompt"])
        self.assertNotIn(row.ref, state["home_prompt"])
        return row.ref

    async def test_admin_and_public_are_separate(self):
        await self.request("/admin/state", status=401)
        await self.request("/admin/start", {}, key="other", status=401)
        await self.admin(
            "state", headers=[("Authorization", "Bearer " + self.owner)], status=401
        )
        for name, value in [("Host", HOST), ("Origin", PUBLIC)]:
            await self.admin("state", headers=[(name, value)], status=404)
        ref = await self.start()
        for path, data in [
            ("/admin/state", None),
            ("/admin/stop", {"id": ref}),
            ("/admin/release", {"id": ref, "answer": SOURCE}),
        ]:
            await self.remote(path, data, key=self.owner, status=404)
        self.assertEqual((await self.admin("state"))["phase"], "ready")
        data = {"subject": SUBJECT}
        for headers in [
            [("Host", "127.0.0.1:31772")],
            [("Origin", PUBLIC)],
            [("Host", HOST), ("Host", HOST)],
        ]:
            await self.remote(self.ask, data, headers=headers, status=404)
        await self.remote(self.ask + "?id=one", data, status=404)
        await self.request(self.ask, data, key=self.owner, status=404)
        key = (await self.remote(self.ask, data))["key"]
        await self.request("/admin/state", key=key, status=401)
        await self.remote("/result", key=self.owner, status=404)
        await self.remote(
            "/result", key=key, headers=[("Authorization", "Bearer " + key)], status=404
        )

    async def test_request_is_preapproved_for_exact_subject_once(self):
        for values in [
            ("social", "@example\nmessage"),
            ("repository", "repo/../../user"),
            ("repository", "https://github.com/user/repo"),
            ("reference", ["topic"]),
            ("arbitrary", SUBJECT),
        ]:
            await self.admin(
                "start",
                {"domain": values[0], "subject": values[1], "mode": "link"},
                status=404,
            )
        self.assertEqual((await self.admin("state"))["phase"], "idle")
        await self.start()
        await self.remote(self.work, status=404)
        await self.remote(self.reply, {"answer": SOURCE}, status=404)
        for rejected in [
            {"subject": "@other"},
            {"subject": SUBJECT, "history": "extra"},
            {"subject": [SUBJECT]},
            {"subject": SUBJECT, "target": "other"},
            b'{"subject":"@example","subject":"@example"}',
            b"[]",
            b"\xff",
            b" " * (LIMIT + 1),
        ]:
            await self.remote(self.ask, rejected, status=404)
        await self.remote(
            self.ask,
            b'{"subject":"@example"}',
            headers=[("Content-Type", "text/plain")],
            status=404,
        )
        self.assertEqual((await self.admin("state"))["phase"], "ready")
        body = {"subject": SUBJECT}
        replies = await asyncio.gather(
            *(self.remote(self.ask, body, status=(200, 404)) for _ in range(2))
        )
        self.assertEqual([r["status"] for r in replies if r], ["waiting"])
        self.assertEqual(await self.remote(self.work), body)
        self.assertEqual(self.calls, [])

    async def test_recipient_draft_requires_owner_release_and_home_receipt(self):
        ref = await self.start()
        key = (await self.remote(self.ask, {"subject": SUBJECT}))["key"]
        state = await self.phase("waiting")
        self.assertIn(self.work, state["prompt"])
        self.assertIn(self.reply, state["prompt"])
        self.assertNotIn(key, json.dumps(state))
        self.assertNotIn(self.ask, state["prompt"])
        await self.remote("/received", {}, key=key, status=404)
        await self.remote(self.reply, {"answer": SOURCE}, status=404)
        self.assertEqual(await self.remote(self.work), {"subject": SUBJECT})
        for answer in ["", " ", "\x01", "x" * 8501, 3, [SOURCE]]:
            await self.remote(self.reply, {"answer": answer}, status=404)
        await self.remote(self.reply, {"answer": SOURCE, "release": True}, status=404)
        self.assertEqual(
            await self.remote(self.reply, {"answer": SOURCE}), {"status": "review"}
        )
        await self.remote(self.reply, {"answer": "replacement"}, status=404)
        await self.remote("/result", status=404)
        await self.remote("/result", key=self.desk.current.reply_id, status=404)
        self.assertEqual(await self.remote("/result", key=key), {"status": "review"})
        self.assertEqual((await self.admin("state"))["draft"], SOURCE)
        await self.admin("release", {"id": "old", "answer": SOURCE}, status=404)
        await self.request(
            "/admin/release", {"id": ref, "answer": SOURCE}, key=key, status=401
        )
        self.assertEqual(await self.remote("/result", key=key), {"status": "review"})
        final = SOURCE + " Reviewed"
        await self.admin("release", {"id": ref, "answer": final})
        await self.admin("release", {"id": ref, "answer": "changed"}, status=404)
        await self.remote("/received", {}, key=key, status=404)
        self.assertEqual(
            await self.remote("/result", key=key),
            {"status": "completed", "answer": final},
        )
        self.assertTrue((await self.admin("state"))["fetched"])
        await self.remote("/received", {"answer": final}, key=key, status=404)
        await self.remote("/received", {}, key=key)
        self.assertTrue((await self.admin("state"))["sent"])
        await self.remote("/result", key=key, status=404)
        await self.remote("/received", {}, key=key, status=404)

    async def test_ambiguous_media_types_cannot_start_an_exchange(self):
        await self.start()
        for headers in (
            [("Content-Type", "application/json; charset=ISO-8859-1")],
            [("Content-Type", "application/json")] * 2,
        ):
            await self.remote(
                self.ask, b'{"subject":"@example"}', headers=headers, status=404
            )
        self.assertEqual((await self.admin("state"))["phase"], "ready")

    async def test_repository_uses_only_the_selected_read(self):
        ref = await self.start("repository", PROJECT)
        await self.remote(self.ask, {"subject": "other/project"}, status=404)
        self.assertEqual(self.calls, [])
        key = (await self.remote(self.ask, {"subject": PROJECT}))["key"]
        self.assertTrue(await asyncio.to_thread(self.lookup_started.wait, 1))
        self.assertEqual(self.calls, [PROJECT])
        await self.remote(self.work, status=404)
        await self.remote(self.reply, {"answer": SOURCE}, status=404)
        await self.admin("release", {"id": ref, "answer": SOURCE}, status=404)
        self.assertEqual(await self.remote("/result", key=key), {"status": "working"})
        self.allow.set()
        self.assertEqual((await self.phase("completed"))["answer"], TOPICS)
        self.assertEqual((await self.remote("/result", key=key))["answer"], TOPICS)
        self.assertEqual(self.calls, [PROJECT])

    async def test_stop_invalidates_pending_read_and_old_credentials(self):
        ref = await self.start("repository", PROJECT)
        key = (await self.remote(self.ask, {"subject": PROJECT}))["key"]
        self.assertTrue(await asyncio.to_thread(self.lookup_started.wait, 1))
        await self.admin("stop", {"id": "other"}, status=404)
        await self.admin("stop", {"id": ref})
        self.allow.set()
        await self.phase("idle")
        self.assertTrue(self.link_closed.is_set())
        await self.remote("/result", key=key, status=404)
        await self.remote(self.ask, {"subject": PROJECT}, status=404)
        await self.start()
        await self.remote("/result", key=key, status=404)
        await self.admin("stop", {"id": ref}, status=404)
        self.assertNotIn(TOPICS, json.dumps(await self.admin("state")))

    async def test_expiry_blocks_results_and_clears_pending_draft(self):
        await self.start()
        key = (await self.remote(self.ask, {"subject": SUBJECT}))["key"]
        await self.remote(self.work)
        await self.remote(self.reply, {"answer": SOURCE})
        with self.desk.lock:
            row = self.desk.current
            row.deadline = time.monotonic() - 1
        await self.remote("/result", key=key, status=404)
        await self.admin("release", {"id": row.ref, "answer": SOURCE}, status=404)
        await asyncio.to_thread(self.desk.work.result, timeout=3)
        state = await self.admin("state")
        self.assertEqual(state["phase"], "expired")
        self.assertFalse({"draft", "subject", "answer"} & state.keys())
        self.assertIsNone(row.poll_key)
        self.assertIsNone(row.draft)
        self.assertIsNone(row.subject)
        self.assertTrue(self.link_closed.is_set())

    async def test_local_mode_never_opens_a_link(self):
        await self.start("reference", "Public reference", "local")
        state = await self.phase("waiting")
        self.assertIn("Public reference", state["prompt"])
        self.assertIsNone(self.public)
        await self.admin("release", {"id": state["id"], "answer": SOURCE})
        self.assertEqual((await self.phase("completed"))["answer"], SOURCE)
        self.assertEqual(self.calls, [])

    async def test_lookup_failures_never_disclose_diagnostics(self):
        self.desk.lookup = AsyncMock(side_effect=RuntimeError("secret diagnostic"))
        await self.start("repository", PROJECT)
        key = (await self.remote(self.ask, {"subject": PROJECT}))["key"]
        state = await self.phase("unavailable")
        self.assertNotIn("secret diagnostic", json.dumps(state))
        self.assertNotIn("answer", state)
        self.assertEqual(
            await self.remote("/result", key=key), {"status": "unavailable"}
        )
        self.desk.lookup.assert_awaited_once_with(PROJECT)


class Repository(unittest.IsolatedAsyncioTestCase):
    async def test_read_only_tool_and_result_envelope(self):
        # Replace the HTTP and MCP clients before calling the recipe. No DNS or network.
        self.enterContext(patch.object(personal_routes.httpx2, "AsyncClient"))
        stream = self.enterContext(
            patch.object(personal_routes, "streamable_http_client")
        )
        client = self.enterContext(patch.object(personal_routes, "Client"))
        remote = client.return_value.__aenter__.return_value
        remote.list_tools = AsyncMock()
        remote.call_tool = AsyncMock()
        with self.assertRaises(RelayError):
            await personal_routes.wiki("../private")
        stream.assert_not_called()

        name = "read_wiki_structure"
        for tool in [
            SimpleNamespace(
                name="generate_wiki", input_schema={"properties": {"repoName": {}}}
            ),
            SimpleNamespace(name=name, input_schema={"properties": {"repo": {}}}),
        ]:
            remote.list_tools.return_value = SimpleNamespace(tools=[tool])
            with self.assertRaises(RelayError):
                await personal_routes.wiki(PROJECT)
        remote.call_tool.assert_not_awaited()

        remote.list_tools.return_value = SimpleNamespace(
            tools=[
                SimpleNamespace(
                    name=name, input_schema={"properties": {"repoName": {}}}
                )
            ]
        )
        body = f"Available pages for {PROJECT}:\n- 1 Overview\n- 2 Tools\n"
        part = SimpleNamespace(type="text", text=body)
        for failed, parts in [
            (True, [part]),
            (False, []),
            (False, [part, part]),
            (False, [SimpleNamespace(type="image", text=body)]),
            (
                False,
                [
                    SimpleNamespace(
                        type="text", text=body.replace(PROJECT, "other/repo")
                    )
                ],
            ),
            (
                False,
                [
                    SimpleNamespace(
                        type="text", text=f"Available pages for {PROJECT}:\n"
                    )
                ],
            ),
        ]:
            remote.call_tool.return_value = SimpleNamespace(
                is_error=failed, content=parts
            )
            with self.assertRaises(RelayError):
                await personal_routes.wiki(PROJECT)

        remote.call_tool.return_value = SimpleNamespace(is_error=False, content=[part])
        answer = await personal_routes.wiki(PROJECT)
        self.assertIn("https://deepwiki.com/" + PROJECT, answer)
        self.assertIn("SHA-256 " + hashlib.sha256(body.encode()).hexdigest(), answer)
        self.assertIn("- 1 Overview\n- 2 Tools", answer)
        for call in remote.call_tool.await_args_list:
            self.assertEqual(call.args, (name, {"repoName": PROJECT}))
        for call in stream.call_args_list:
            self.assertEqual(call.args, ("https://mcp.deepwiki.com/mcp",))


if __name__ == "__main__":
    unittest.main()
