"""Isolated legacy MCP Tasks fixture. No accounts or side effects."""

import json
import sys
from pathlib import Path

log = Path(sys.argv[1])
for line in sys.stdin:
    req = json.loads(line)
    method = req["method"]
    if "id" not in req:
        continue
    params = req.get("params", {})
    task = {
        "taskId": "t1",
        "status": "working",
        "createdAt": "2026-01-01T00:00:00Z",
        "lastUpdatedAt": "2026-01-01T00:00:00Z",
        "ttl": 60000,
    }
    if method == "initialize":
        result = {
            "protocolVersion": "2025-11-25",
            "serverInfo": {"name": "demo", "version": "1"},
            "capabilities": {
                "tools": {},
                "tasks": {"requests": {"tools": {"call": {}}}},
            },
        }
    elif method == "tools/list":
        result = {
            "tools": [
                {
                    "name": "deliver",
                    "inputSchema": {
                        "type": "object",
                        "properties": {"message": {"type": "string"}},
                    },
                    "execution": {"taskSupport": "optional"},
                }
            ]
        }
    elif method == "tools/call":
        assert params["name"] == "deliver" and params["arguments"] == {
            "message": "sample"
        }
        with log.open("a") as f:
            f.write("call\n")
        result = (
            {"task": task}
            if "task" in params
            else {"content": [{"type": "text", "text": "sent"}]}
        )
    elif method == "tasks/get":
        assert params["taskId"] == "t1"
        result = {**task, "status": "completed"}
    elif method == "tasks/result":
        assert params["taskId"] == "t1"
        result = {"content": [{"type": "text", "text": "delivered"}]}
    else:
        raise RuntimeError(method)
    print(json.dumps({"jsonrpc": "2.0", "id": req["id"], "result": result}), flush=True)
