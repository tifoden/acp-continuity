# Run your first delegation

[Existing MCP or A2A](./bridge.md)

Ask a library assistant when a branch closes. Your home agent remembers the neighborhood and the user's commute. The library needs just the neighborhood. In this example you can see exactly which memory fields reach its handler.

For a connected service, follow the [Poppy integration guide](./poppy.md).

## Get the code

Use Git, Python 3.11 or newer and a POSIX shell. The Python SDK runs on the standard library. Both agents run on your machine and talk over HTTP. The branch data is fictional.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## Start both agents

Save this as `hours.py` in the repository root. The shared `answer_skill` contract lets a specialist receive a question and return text and a list of sources, which may be empty.

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, serve
from acp_continuity.answer import answer_skill, ask

def library(question, context):
    print("Library received", sorted(context))
    hours = {"Juniper": "18:00", "Willow": "20:00"}
    closing = hours[context["regionHint"]]
    return {"text": f"The branch closes at {closing}.", "sources": []}

token = secrets.token_urlsafe(32)
skill = answer_skill(library, required_context=("regionHint",))
provider = Provider("Library", [skill], {token: "reader"})
memory = {"regionHint": "Juniper", "commuteMinutes": 25}

with serve(provider) as origin:
    home = Router([Peer(origin, token)], allow_loopback=True)
    result = ask(
        home, "When does the branch close?", memory=memory,
        policy=Policy(allowed_context=("regionHint",)),
    )
    print(result.output["text"])
    print("Allow", memory["commuteMinutes"], "minutes to get there.")
```

Run it from the same directory. The `PYTHONPATH` setting applies to this command only.

```sh
PYTHONPATH=src python3 -B hours.py
```

```text
Library received ['regionHint']
The branch closes at 18:00.
Allow 25 minutes to get there.
```

## Follow the question

The home reads the provider's public card, then proposes a read-only request without sending the question. The library offers to answer if it receives `regionHint`. The home checks its policy and sends the full question with that one value. The final line comes from memory at home. The server shuts down when the script exits.

Change `Juniper` to `Willow` in `memory` and run again. You should see `20:00`. Then change `allowed_context` to `()`. The home raises `NoMatch` before the handler can print anything.

## Choose your next step

[Compare two offers in Python](./python.md), [run both roles in Node.js](./javascript.md) or [see what each agent can learn](./concepts.md).
