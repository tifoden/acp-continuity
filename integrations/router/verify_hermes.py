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

    def owner(op, **data):
        headers = {"Authorization": "Bearer " + config["owner"], "Content-Type": "application/json"}
        payload = json.dumps(dict(provider="muse", op=op, **data)).encode()
        request = urllib.request.Request(url + "/owner", payload, headers)
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=3) as res:
            return json.load(res)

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
    finally:
        shutdown_mcp_servers()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, subprocess.Popen(
        ["node", str(Path(__file__).with_name("loopback.mjs"))],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as child:
        try:
            check(json.loads(child.stdout.readline()), folder)
        finally:
            child.terminate()
