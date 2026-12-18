# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["hermes-agent[mcp]==0.19.0"]
# ///
"""Exercise the Hermes registry with synthetic, temporary identities only."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request


def check(config, home):
    os.environ["HERMES_HOME"] = home
    url = "http://" + config["address"]
    servers = {
        role: dict(url=url + path, headers={"Authorization": "Bearer " + config[role]})
        for role, path in [("home", "/mcp"), ("receiver", "/receiver/mcp")]
    }
    Path(home, "config.yaml").write_text(json.dumps(dict(mcp_servers=servers)))
    from tools.mcp_tool import discover_mcp_tools, shutdown_mcp_servers
    from tools.registry import registry

    names = discover_mcp_tools()

    def run(tool, /, **args):
        name, = [n for n in names if n.endswith("__" + tool)]
        result = json.loads(registry.dispatch(name, args))
        return json.loads(result["result"])

    def post(role, path, op, **data):
        headers = {"Authorization": "Bearer " + config[role], "Content-Type": "application/json"}
        payload = json.dumps(dict(provider="muse", op=op, **data)).encode()
        request = urllib.request.Request(url + path, payload, headers)
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=3) as res:
            return json.load(res)

    def owner(op, **data):
        return post("owner", "/owner", op, **data)

    def receiver(op, **data):
        return post("receiver", "/operations", op, **data)

    try:
        pair = dict(connector="library", action="find")
        version = run("acp_revision")
        report = run("acp_report", **version, tools=[dict(**pair, state="connected", effect="read")])
        assert not run("acp_discover")["tools"]
        owner("listObserved", revision=report["revision"], **pair)
        tool, = run("acp_discover")["tools"]
        job = run("acp_request", tool=tool["name"], subject="paper")
        assert job["status"] == "approval_required"
        assert run("acp_claim")["status"] == "empty"
        pending, = owner("inspect")["requests"]
        assert pending["job"] == job["job"] and pending["subject"] == "paper"
        owner("approve", key=pending["key"], job=pending["job"])
        work = run("acp_claim")
        assert work["personal"]["action"] == "find"
        run("acp_complete", job=work["job"], answer="Example")
        assert run("acp_result", job=job["job"])["answer"] == "Example"
        print("PASS  Hermes tool registry, discovery, approval and synthetic return")

        binding = dict(connector="outbox", account="local", version="v1",
                       action="deliver", effect="message")
        assert receiver("sync", tools=[binding])["count"] == 1
        actions = run("acp_actions")
        action, = actions["tools"]
        operation_id = actions["operation_id"]
        terms = dict(recipient="test", channel="memory", body="Example", tags=["one", "two"])
        ref = dict(tool=action["tool"], operation_id=operation_id)
        proposal = run("acp_prepare", **ref, terms=terms,
                       expires_at=actions["expires_at"])
        assert proposal["status"] == "approval_required"
        assert receiver("claim")["status"] == "empty"
        review, = owner("inspect")["operations"]
        assert review["terms"] == terms and review["binding"] == binding
        approve = dict(operation_id=operation_id, revision=proposal["revision"])
        assert owner("approveAction", **approve)["status"] == "queued"
        claim = receiver("claim")
        assert claim["terms"] == terms and claim["revision"] == review["revision"]
        inbox = {operation_id: claim["terms"]}
        assert inbox[operation_id]["body"] == "Example"
        receiver("finish", **approve, lease=claim["lease"], status="completed", receipt="local-1")
        assert run("acp_status", **ref)["receipt"] == "local-1"
        assert owner("approveAction", **approve)["status"] == "completed"
        assert receiver("claim")["status"] == "empty"
        print("PASS  Hermes structured action, isolated inbox and receipt replay")
    finally:
        shutdown_mcp_servers()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, subprocess.Popen(
        ["node", str(Path(__file__).with_name("loopback.mjs")), "--operations"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as child:
        try:
            check(json.loads(child.stdout.readline()), folder)
        finally:
            child.terminate()
