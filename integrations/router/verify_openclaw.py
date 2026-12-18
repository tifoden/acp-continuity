"""Run the installed OpenClaw CLI against two disposable ACP roles."""

import json
import os
from pathlib import Path
import subprocess
import tempfile


def probe(config, folder):
    env = {"HOME": folder, "PATH": os.environ["PATH"], "OPENCLAW_STATE_DIR": folder}
    path = Path(folder, "openclaw.json")
    env["OPENCLAW_CONFIG_PATH"] = str(path)
    for role, endpoint in [("home", "/mcp"), ("receiver", "/receiver/mcp")]:
        server = {
            "url": "http://" + config["address"] + endpoint,
            "transport": "streamable-http",
            "headers": {"Authorization": "Bearer " + config[role]},
        }
        path.write_text(json.dumps({"mcp": {"servers": {role: server}}}))
        path.chmod(0o600)
        run = subprocess.run(["openclaw", "mcp", "probe", role, "--json"],
                             env=env, timeout=12, capture_output=True, text=True)
        if run.returncode:
            raise RuntimeError((run.stderr or run.stdout).replace(config[role], "***")[-800:])
        data = json.loads(run.stdout)
        expected = {
            "home": {"acp_discover", "acp_request", "acp_result", "acp_threads_search", "acp_actions", "acp_prepare", "acp_status"},
            "receiver": {"acp_claim", "acp_complete", "acp_revision", "acp_report"},
        }
        assert not data["diagnostics"]
        assert set(data["tools"]) == {role + "__" + name for name in expected[role]}
        print("PASS  OpenClaw MCP probe for", role)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, subprocess.Popen(
        ["node", str(Path(__file__).with_name("loopback.mjs")), "--operations"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as child:
        try:
            probe(json.loads(child.stdout.readline()), folder)
        finally:
            child.terminate()
