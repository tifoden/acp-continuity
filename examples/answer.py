"""Swap the local fixture for a native agent's read-only function."""

import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from acp_continuity import Peer, Policy, Provider, Router, serve
from acp_continuity.answer import answer_skill, ask


def native_answer(question, context):
    # Example connector. An integrated bot can call its own read-only model here.
    walks = {"Riverside": "Greenway Park", "Old Town": "Cedar Park"}
    if "walk" not in question or context["regionHint"] not in walks:
        return {"text": "No walks match that area.", "sources": []}
    return {"text": walks[context["regionHint"]], "sources": []}


if __name__ == "__main__":
    token = secrets.token_urlsafe(32)
    agent = Provider(
        "Walking Guide",
        [
            answer_skill(
                native_answer, locales=("en-US",), required_context=("regionHint",)
            )
        ],
        {token: "linked-account"},
    )
    memory = {
        "regionHint": "Riverside",
        "preferredTime": "4 p.m.",
        "private": "home only",
    }
    with serve(agent) as url:
        home = Router([Peer(url, token)], allow_loopback=True)
        answer = ask(
            home,
            "Where can I go for a walk?",
            memory=memory,
            policy=Policy(locale="en-US", allowed_context=("regionHint",)),
        )
        print(f"The specialist recommends {answer.output['text']}.")
        print(f"Only the home agent knows you prefer {memory['preferredTime']}")
