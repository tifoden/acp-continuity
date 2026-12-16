"""One conversation, two independently authenticated peers. No remote side effects."""

from __future__ import annotations

import argparse
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from acp_continuity import (  # noqa: E402
    ApprovalRequired,
    Peer,
    Policy,
    Provider,
    Router,
    Skill,
    current_call,
    serve,
)

FIND = "org.example.walk.find.v1"
SAVE = "org.example.notes.save.v1"
PLACES = {"Riverside": "Greenway Park", "Old Town": "Cedar Park"}


def find(data, context):
    if data != {"activity": "walk"} or context.get("district") not in PLACES:
        raise ValueError
    return {"place": PLACES[context["district"]]}


def run(interactive=False):
    # In a host application the local model or a trusted workflow selects an
    # approved capability ID. No remote agent can select the next action.
    memory = {"district": "Riverside", "tone": "brief", "private_note": "never shared"}
    notes = {}

    def save(data, context):
        if set(data) != {"title"} or data["title"] not in PLACES.values() or context:
            raise ValueError
        call = current_call()
        notes[(call.principal, call.offer_id)] = data["title"]
        return {"saved": True}

    lookup_key, notes_key = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    geo = Provider(
        "Maps",
        [Skill(FIND, "Find a place to walk", find, ("en-US",), ("district",))],
        {lookup_key: "local-map-account"},
    )
    writer = Provider(
        "Notes",
        [Skill(SAVE, "Save a private note", save, ("en-US",), effect="write")],
        {notes_key: "separate-notes-account"},
        grants={"separate-notes-account": (SAVE,)},
    )
    with serve(geo) as maps, serve(writer) as notebook:
        home = Router(
            [
                Peer(maps, lookup_key, context_keys=("district",)),
                Peer(notebook, notes_key, context_keys=()),
            ],
            allow_loopback=True,
        )
        print("Discovered skills", home.discover())
        result = home.delegate(
            FIND,
            {"activity": "walk"},
            memory=memory,
            policy=Policy(locale="en-US", allowed_context=("district",)),
        )
        # A typed projection keeps unexpected text and extra instructions local.
        if (
            set(result.output) != {"place"}
            or result.output["place"] not in PLACES.values()
        ):
            raise ValueError("Unrecognized place")
        place = result.output["place"]
        print(
            f"Home agent · Try a walk through {place}." if memory["tone"] == "brief" else place
        )

        def consent(review):
            print(
                "Review before sharing",
                review.provider,
                review.offer["skill"],
                review.input,
                review.context,
            )
            if not interactive:
                return False
            return (
                input("Save this place to a temporary note? [y/N] ").strip().lower() == "y"
            )

        try:
            response = home.delegate(
                SAVE,
                {"title": place},
                memory=memory,
                policy=Policy(locale="en-US", effect="write"),
                approve=consent,
            )
        except ApprovalRequired:
            print("No approval. The notes service did not receive the place.")
        else:
            if response.output != {"saved": True}:
                raise ValueError("Unexpected receipt")
            print("Saved to temporary notes", list(notes.values()))
        return list(notes.values())


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument(
        "--interactive", action="store_true", help="prompt before the in-memory write"
    )
    run(args.parse_args().interactive)
