"""Closed inventory contracts and optional workload bands over ordinary ACP."""

from __future__ import annotations

import re
import secrets
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from acp_continuity import (
    Approval,
    ApprovalRequired,
    OutcomeUnknown,
    Peer,
    Provider,
    Result,
    Router,
    Skill,
    serve,
)
from acp_continuity import wire as w
from acp_continuity.wire import Json, ProtocolError, check

GENERAL = "org.example.inventory.v1"
SMALL = "org.example.inventory.small.v1"
BATCH = "org.example.inventory.batch.v1"

# Advertise all three fixed contracts independently of any particular request.
BANDS = {GENERAL: (1, 64), SMALL: (1, 8), BATCH: (9, 64)}
ETA_MS = {GENERAL: 700, SMALL: 120, BATCH: 700}
SKU = re.compile(r"[A-Z0-9][A-Z0-9-]{1,31}")


@dataclass(frozen=True)
class Disclosure:
    skill: str
    minimum: int
    maximum: int
    candidates: tuple[str, ...]


def _input(data: Json, skill: str) -> tuple[str, ...]:
    check(type(data) is dict and data.keys() == {"skus"})
    skus = data["skus"]
    low, high = BANDS[skill]
    check(type(skus) is list and low <= len(skus) <= high)
    check(all(type(item) is str and SKU.fullmatch(item) for item in skus))
    check(len(set(skus)) == len(skus))
    return tuple(skus)


def _output(data: Json, skus: tuple[str, ...]) -> Json:
    check(type(data) is dict and data.keys() == {"availability"})
    flags = data["availability"]
    check(type(flags) is dict and flags.keys() == set(skus))
    check(all(type(flag) is bool for flag in flags.values()))
    return data


def inventory_skills(
    read_stock: Callable[[tuple[str, ...]], Json],
) -> tuple[Skill, ...]:
    """Validate the selected band's limits again before invoking the connector."""

    def bind(name: str) -> Skill:
        def handle(data: Json, context: Json) -> Json:
            check(type(context) is dict and not context)
            skus = _input(data, name)
            return _output(read_stock(skus), skus)

        lo, hi = BANDS[name]
        return Skill(
            name, f"Check stock for {lo} to {hi} SKUs", handle, eta_ms=ETA_MS[name]
        )

    return tuple(bind(name) for name in BANDS)


def lookup(
    peers: Iterable[Peer],
    request: Json,
    *,
    approve: Callable[[Approval], bool],
    share_band: Callable[[Disclosure], bool] | None = None,
    allow_loopback: bool = False,
) -> Result:
    """Use a generic proposal unless the home expressly enables a size disclosure."""
    check(callable(approve))
    snapshot = w.decode(w.encode(request))
    skus = _input(snapshot, GENERAL)
    peers = tuple(peers)
    home = Router(peers, allow_loopback=allow_loopback)
    skill = GENERAL
    if share_band is not None:
        skill = SMALL if len(skus) <= BANDS[SMALL][1] else BATCH
        disclosure = Disclosure(skill, *BANDS[skill], tuple(p.origin for p in peers))
        if share_band(disclosure) is not True:
            raise ApprovalRequired("Workload disclosure declined")

    result = home.delegate(skill, snapshot, approve=approve)
    try:
        _output(result.output, skus)
    except ProtocolError:
        # Acceptance already crossed the boundary. Preserve the original IDs.
        raise OutcomeUnknown(
            result.provider, result.offer["offerId"], result.message_id
        ) from None
    return result


def demo() -> Result:
    """Fixed consent for a disposable offline fixture with two known SKUs."""
    token = secrets.token_urlsafe(32)
    request = {"skus": ["COAT-1", "HAT-2"]}

    def stock(skus):
        return {"availability": {sku: sku == "COAT-1" for sku in skus}}

    provider = Provider("Shop", inventory_skills(stock), {token: "buyer"})
    with serve(provider) as origin:
        return lookup(
            [Peer(origin, token)],
            request,
            share_band=lambda hint: hint == Disclosure(SMALL, 1, 8, (origin,)),
            approve=lambda review: (
                review.provider == origin
                and review.input == request
                and review.offer["skill"] == SMALL
                and not review.context
            ),
            allow_loopback=True,
        )


if __name__ == "__main__":
    result = demo()
    print(result.offer["skill"], result.output)
