# Compare two providers in Python

Two library services can find a quiet reading room. One estimates 40 milliseconds and requests a branch plus a floor preference. The other estimates 300 milliseconds and needs only a branch. Which one should see the request?

## Prepare a checkout

Use Python 3.11 or newer and a POSIX shell. Skip this step if you already have a checkout. Run the example from its root.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## Give both services the same contract

Save this as `rooms.py`. Both providers implement `org.example.library.room.v1`. A successful lookup returns the name of one reading room. The room names and estimates are illustrative.

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, Skill, serve

ROOM = "org.example.library.room.v1"
rooms = {"ground": "Garden Room", "upper": "Sky Room"}

def lookup(data, context):
    if data != {"use": "reading"} or context["branch"] != "Juniper":
        raise ValueError("Unsupported request")
    floor = context.get("floor", "ground")
    return {"room": rooms[floor]}

def library(name, keys, eta):
    token = secrets.token_urlsafe(32)
    skill = Skill(ROOM, "Find a reading room", lookup,
                  required_context=keys, eta_ms=eta)
    return Provider(name, [skill], {token: "reader"}), token

fast, fast_key = library("Floor finder", ("branch", "floor"), 40)
basic, basic_key = library("Branch desk", ("branch",), 300)
memory = {"branch": "Juniper", "floor": "upper", "card": "home only"}

with serve(fast) as a, serve(basic) as b:
    names = {a: "Floor finder", b: "Branch desk"}
    home = Router([
        Peer(a, fast_key, context_keys=("branch", "floor")),
        Peer(b, basic_key, context_keys=("branch",)),
    ], allow_loopback=True)
    result = home.delegate(
        ROOM, {"use": "reading"}, memory=memory,
        policy=Policy(allowed_context=("branch", "floor")),
    )
    for decision in result.decisions:
        print(names[decision.provider], decision.reason)
    if set(result.output) != {"room"} or result.output["room"] not in rooms.values():
        raise ValueError("Unexpected room")
    print("Recommended room", result.output["room"])
```

## Inspect the choice

```sh
PYTHONPATH=src python3 -B rooms.py
```

```text
Floor finder eligible
Branch desk selected
Recommended room Garden Room
```

Both offers fit the policy. The reference router first minimizes the number of disclosed fields. Price, retention, estimated latency and configured peer order break ties in that order. The branch desk receives no floor preference, so it returns the ground-floor room. Neither service receives the card number.

## Change one constraint

Add `max_eta_ms=100` inside `Policy(...)` and run again. The branch desk declines because its estimate exceeds the limit. The floor finder receives both approved fields and recommends the Sky Room. The limit applies to the quote. It does not cancel a running operation.

Now keep the limit and set `allowed_context=("branch",)`. The floor finder requires a key the task forbids. The router raises `NoMatch` without sending the input to either service. In your application, inspect the exception's `decisions` before asking the user to change a constraint.

Read the [Python SDK reference](https://github.com/tifoden/acp-continuity/blob/main/docs/PYTHON.md) for provider authorization and recovery after an uncertain result.
