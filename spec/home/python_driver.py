"""Translate the portable home scenario to the local Python SDK."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import (
    ApprovalRequired,
    NoMatch,
    OutcomeUnknown,
    Peer,
    Policy,
    Router,
    ProtocolError,
)


def run(task):
    for key in ("origin", "token"):
        if len({p[key] for p in task["peers"]}) != len(task["peers"]):
            return {"status": "no-route", "reviews": []}
    peers = [
        Peer(
            p["origin"],
            p["token"],
            skills=tuple(p["skills"]),
            context_keys=tuple(p["contextKeys"]),
        )
        for p in task["peers"]
    ]
    home = Router(peers, allow_loopback=True, timeout=3)
    limits = task["policy"]
    policy = Policy(
        locale=limits["locale"],
        effect=limits["effect"],
        max_price_micros=limits["maxPriceMicros"],
        max_retention_s=limits["maxRetentionSeconds"],
        max_eta_ms=limits["maxEtaMs"],
        allowed_context=tuple(limits["allowedContext"]),
    )
    reviews = []

    def decide(view):
        reviews.append(
            {
                "provider": view.provider,
                "offer": view.offer,
                "input": view.input,
                "context": view.context,
            }
        )
        return task["approval"] == "allow"

    try:
        result = home.delegate(
            task["skill"],
            task["input"],
            memory=task["memory"],
            policy=policy,
            approve=None if task["approval"] == "omit" else decide,
        )
        if task["skill"] == "org.example.lookup.v1" and result.output != {
            "value": task["input"]["query"]
        }:
            raise OutcomeUnknown(
                result.provider, result.offer["offerId"], result.message_id
            )
        return {
            "status": "ok",
            "provider": result.provider,
            "output": result.output,
            "offerId": result.offer["offerId"],
            "messageId": result.message_id,
            "reviews": reviews,
        }
    except (NoMatch, ProtocolError):
        return {"status": "no-route", "reviews": reviews}
    except ApprovalRequired:
        return {"status": "approval-required", "reviews": reviews}
    except OutcomeUnknown as exc:
        return {
            "status": "uncertain",
            "provider": exc.provider,
            "offerId": exc.offer_id,
            "messageId": exc.message_id,
            "reviews": reviews,
        }


if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin))))
