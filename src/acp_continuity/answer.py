"""Optional shared contract for a specialist's read-only answer."""

from __future__ import annotations

import re
from collections.abc import Callable

from .client import OutcomeUnknown, Policy, Result, Router
from .provider import Skill
from .wire import Json, ProtocolError, check

ANSWER = "acp.continuity.answer.v1"
_DEFAULT = Policy()
_LIMITS = {"regionHint": 120, "brief": 1000}


def _text(value: object, limit: int) -> None:
    check(isinstance(value, str) and 1 <= len(value) <= limit)


def _validate(question: str, context: Json) -> None:
    _text(question, 4000)
    check(context.keys() <= _LIMITS.keys())
    for k, v in context.items():
        _text(v, _LIMITS[k])


def _answer(output: Json) -> Json:
    check(type(output) is dict and set(output) == {"text", "sources"})
    _text(output["text"], 16000)
    items = output["sources"]
    check(type(items) is list and len(items) <= 12)
    for source in items:
        check(type(source) is dict and set(source) == {"title", "url"})
        _text(source["title"], 240)
        _text(source["url"], 2048)
        check(re.fullmatch(r"https://[^\s/?#@]+(?:[/?#][^\s]*)?", source["url"]))
    return output


def answer_skill(
    handler: Callable[[str, Json], Json],
    *,
    locales: tuple[str, ...] = ("en",),
    required_context: tuple[str, ...] = (),
    price_micros: int = 0,
    retention_s: int = 0,
    eta_ms: int = 1000,
) -> Skill:
    """Wrap an existing agent restricted to read-only tools and the agreed terms."""
    check(set(required_context) <= _LIMITS.keys())

    def invoke(data: Json, context: Json) -> Json:
        check(set(data) == {"question"})
        _validate(data["question"], context)
        return _answer(handler(data["question"], context))

    return Skill(
        ANSWER,
        "Answer using a read-only specialist",
        invoke,
        locales,
        required_context,
        price_micros=price_micros,
        retention_s=retention_s,
        eta_ms=eta_ms,
    )


def ask(
    home: Router,
    question: str,
    *,
    memory: Json | None = None,
    policy: Policy = _DEFAULT,
) -> Result:
    """Route only within a preselected domain-specific pool. No automatic link opening."""
    check(policy.effect == "read" and set(policy.allowed_context) <= _LIMITS.keys())
    memory = memory if memory is not None else {}
    subset = {k: memory[k] for k in policy.allowed_context if k in memory}
    _validate(question, subset)
    result = home.delegate(ANSWER, {"question": question}, memory=subset, policy=policy)
    try:
        _answer(result.output)
    except ProtocolError:
        # The remote skill may already have executed. Preserve reconciliation IDs.
        raise OutcomeUnknown(
            result.provider, result.offer["offerId"], result.message_id
        ) from None
    return result
