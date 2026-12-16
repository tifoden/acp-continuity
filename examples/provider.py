"""Start a dedicated ASGI fixture with a token supplied by your secret manager."""

import os

from acp_continuity import Provider, Skill, asgi_app


def lookup(data: dict, context: dict) -> dict:
    if set(data) != {"query"} or not isinstance(data["query"], str):
        raise ValueError("Expected only query")
    return {"value": data["query"]}


provider = Provider(
    "Lookup",
    [Skill("org.example.lookup.v1", "Interop fixture", lookup)],
    {os.environ["ACP_TOKEN"]: "test-account"},
)
app = asgi_app(
    provider,
    os.environ["ACP_ORIGIN"],
    allow_loopback=os.environ.get("ACP_ALLOW_LOOPBACK") == "1",
)
