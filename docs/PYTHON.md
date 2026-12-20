# Python SDK

Install the mcp extra for MCP transports. [Connect existing agents, approve a write and resume a Task](https://tifoden.github.io/acp-continuity/docs/bridge/).

[PyPI · 0.4.0a1](https://pypi.org/project/acp-continuity/0.4.0a1/)

```sh
python3 -m pip install acp-continuity==0.4.0a1
```

Install the checkout in a Python 3.11+ virtual environment with `python -m pip install .` or install the supplied wheel. The distribution name is `acp-continuity` and the import name is `acp_continuity`. No third-party runtime dependencies are required. The reference transports are synchronous. Use `asyncio.to_thread` around delegation in an async host.

## Implement a specialist

```python
from acp_continuity import Provider, Skill, current_call

def bind_provider(access_token, lookup_for_user):
    def handle(data, context):
        if set(data) != {"query"} or not isinstance(data["query"], str):
            raise ValueError("Invalid input")
        if not 1 <= len(data["query"]) <= 80:
            raise ValueError("Invalid input")
        if context["district"] not in ("Riverside", "Old Town"):
            raise ValueError("Invalid district")
        account = current_call().principal
        value = lookup_for_user(account, data["query"], context["district"])
        if not isinstance(value, str) or len(value) > 240:
            raise ValueError("Unexpected result")
        return {"value": value, "area": context["district"]}

    skill = Skill("org.example.district.lookup.v1", "Lookup by district", handle,
                  locales=("en-US",), required_context=("district",),
                  effect="read", price_micros=0, retention_s=0, eta_ms=500)
    return Provider("District", [skill], {access_token: "local-account"},
                    grants={"local-account": (skill.id,)})
```

The provider is responsible for user account isolation, authorization, result shape, pricing, deletion and tool restrictions. The token identifies a provider-local principal. `current_call()` returns that alias, skill, locale, offer ID and acceptance message ID only while the handler runs. No raw token is passed to handlers. `serve(provider)` is a context manager for loopback testing. Use [asgi_app](../examples/provider.py) with a trusted public origin for a single-process integration test.

A provider can publish many different skill IDs. The reference provider has one fixed offer template per skill, a default 60-second lifetime and up to 4,096 pending offers. IDs cannot repeat within one card. To generate workload-sensitive quotes, implement the [wire operations](../spec/PROTOCOL.md) under the same pre-disclosure constraints. Quotes must be meaningful without reading the private input.

## Call from a home agent

```python
from acp_continuity import Peer, Policy, Router

def request_place(origin, token, query, memory):
    skill = "org.example.district.lookup.v1"
    home = Router([Peer(origin, token, skills=(skill,), context_keys=("district",))])
    if not isinstance(query, str) or not 1 <= len(query) <= 80:
        raise ValueError("Invalid query")
    if memory["district"] not in ("Riverside", "Old Town"):
        raise ValueError("Invalid district")
    result = home.delegate(skill, {"query": query}, memory=memory,
                           policy=Policy(locale="en-US", allowed_context=("district",)))
    data = result.output
    if (set(data) != {"value", "area"} or data["area"] != memory["district"]
            or not isinstance(data["value"], str) or len(data["value"]) > 240):
        raise ValueError("Unexpected output")
    return data["value"], result.provider
```

Supply multiple peers to negotiate across linked services. Prefer reusing one router per authenticated home account when serving many requests. Each peer needs a distinct origin and credential. Defaults allow up to 64 configured peers, eight in parallel and 30 seconds of socket inactivity per blocking operation. `discover()` returns a mapping from origin to supported IDs, using an empty tuple when no usable card is available. `delegate()` discovers afresh. Per-peer field restrictions intersect with `Policy.allowed_context` and the selected offer.

| API | Meaning |
| --- | --- |
| `Policy(locale, effect, max_price_micros, max_retention_s, max_eta_ms, allowed_context)` | Defaults are `en`, `read`, 0, 0, 30,000 and an empty tuple. Supply tuples for key lists. |
| `approve(review)` | Synchronous local callback. Review has `provider`, `offer`, `input` and `context`. Only literal `True` allows execution. The submitted bytes are frozen before callback invocation. See the [two-provider example](../examples/handoff.py). |
| `Result` | `output`, `provider`, `offer`, acceptance `message_id` and per-candidate `decisions`. Treat all returned content as untrusted. |
| `NoMatch` | No acceptable offer. Check `decisions` for policy or availability reasons. No input was sent. |
| `ApprovalRequired` | Explicit authorization was absent or denied. No execution. |
| `ProtocolError` | Bad configuration, unsupported data, expiration or replay. Check the local contract. |
| `OutcomeUnknown` | Acceptance was attempted without a verified protocol result. Reconcile `provider`, `offer_id` and `message_id`. Never auto-retry. |

The application decides which skill to request. A local model can select from known skill IDs but should never supply provider URLs, credentials, authorization or automatic follow-up actions. If a result fails domain validation after a valid protocol response, stop the workflow. The provider may already have performed the operation.
