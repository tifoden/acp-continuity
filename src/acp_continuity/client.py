"""Home-side discovery, negotiation, disclosure policy and acceptance."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import dataclass, field

from . import transport
from . import wire as w
from .wire import Json


@dataclass(frozen=True)
class Peer:
    origin: str
    token: str = field(repr=False)
    # Optional per-provider restrictions, intersected with task policy.
    skills: tuple[str, ...] | None = None
    context_keys: tuple[str, ...] | None = None

    def __post_init__(self):
        w.check(len(self.token) <= 4096 and w.TOKEN.fullmatch(self.token))
        if self.context_keys is not None:
            w.check(type(self.context_keys) is tuple)
            w.keys(self.context_keys)
        if self.skills is not None:
            w.check(
                type(self.skills) is tuple and all(w.valid_id(s) for s in self.skills)
            )


@dataclass(frozen=True)
class Policy:
    locale: str = "en"
    effect: str = "read"
    max_price_micros: int = 0
    max_retention_s: int = 0
    max_eta_ms: int = 30000
    allowed_context: tuple[str, ...] = ()

    def propose(self, skill: str) -> Json:
        w.keys(self.allowed_context)
        p = {
            "op": "propose",
            "skill": skill,
            "locale": self.locale,
            "effect": self.effect,
            "maxPriceMicros": self.max_price_micros,
            "maxRetentionSeconds": self.max_retention_s,
            "maxEtaMs": self.max_eta_ms,
        }
        w.validate(p)
        return p


@dataclass(frozen=True)
class Decision:
    provider: str
    reason: str


@dataclass(frozen=True)
class Approval:
    provider: str
    offer: Json
    input: Json = field(repr=False)
    context: Json = field(repr=False)


@dataclass(frozen=True)
class Result:
    output: Json = field(repr=False)
    provider: str
    offer: Json
    message_id: str
    decisions: tuple[Decision, ...]


class NoMatch(RuntimeError):
    def __init__(self, decisions: tuple[Decision, ...]):
        super().__init__("No compatible offer")
        self.decisions = decisions


class ApprovalRequired(PermissionError):
    """The selected action has not been approved. No input was sent."""


class OutcomeUnknown(RuntimeError):
    """A request was attempted. Reconcile with the provider before another action."""

    def __init__(self, provider: str, offer_id: str, message_id: str):
        super().__init__("Unconfirmed execution. Do not retry automatically.")
        self.provider, self.offer_id, self.message_id = provider, offer_id, message_id


def _skills(card: Json, origin: str) -> tuple[str, ...]:
    interfaces = card["supportedInterfaces"]
    w.check(
        any(
            i.get("url") == origin + "/acp"
            and i.get("protocolBinding") == "HTTP+JSON"
            and i.get("protocolVersion") == "1.0"
            for i in interfaces
        )
    )
    extensions = card["capabilities"]["extensions"]
    selected = [e for e in extensions if e["uri"] == w.EXT]
    w.check(len(selected) == 1 and selected[0].get("required") is True)
    w.check(selected[0]["params"]["version"] == w.VERSION)
    w.check(
        all(e["uri"] == w.EXT or e.get("required", False) is False for e in extensions)
    )
    ids = tuple(s["id"] for s in card["skills"])
    w.check(ids and len(set(ids)) == len(ids))
    return tuple(s for s in ids if w.valid_id(s))


def _compatible(proposal: Json, offer: Json) -> None:
    w.check(offer["op"] == "offer")
    w.check(all(offer[k] == proposal[k] for k in ("skill", "locale", "effect")))
    w.check(
        offer["priceMicros"] <= proposal["maxPriceMicros"]
        and offer["retentionSeconds"] <= proposal["maxRetentionSeconds"]
        and offer["etaMs"] <= proposal["maxEtaMs"]
    )
    now = time.time()
    w.check(now < offer["expiresAt"] <= now + 120)


class Router:
    def __init__(
        self,
        peers: Iterable[Peer],
        *,
        allow_loopback: bool = False,
        timeout: float = 30.0,
        concurrency: int = 8,
    ):
        self._peers = tuple(peers)
        w.check(
            0 < timeout <= 120
            and 1 <= concurrency <= 64
            and 1 <= len(self._peers) <= 64
        )
        w.check(len({p.origin for p in self._peers}) == len(self._peers))
        w.check(len({p.token for p in self._peers}) == len(self._peers))
        for peer in self._peers:
            transport.verify_origin(peer.origin, allow_loopback)
        self._timeout = timeout
        self._concurrency = concurrency
        self._spent: dict[tuple[str, str], float] = {}
        self._lock = threading.Lock()

    def _claim(self, peer: Peer, proposal: Json, offer: Json) -> None:
        # Protect against an issuer reusing a live offer across concurrent delegates.
        with self._lock:
            _compatible(proposal, offer)
            now = time.monotonic()
            key = (peer.origin, offer["offerId"])
            if len(self._spent) >= 4096:
                self._spent = {k: v for k, v in self._spent.items() if v > now}
            w.check(len(self._spent) < 4096 and self._spent.get(key, 0) <= now)
            self._spent[key] = now + 120

    def _discover(self, peer: Peer) -> tuple[str, ...]:
        try:
            skills = _skills(transport.request(peer.origin, self._timeout), peer.origin)
            return tuple(s for s in skills if peer.skills is None or s in peer.skills)
        except Exception:
            return ()

    def discover(self) -> dict[str, tuple[str, ...]]:
        """Public discovery only. An empty tuple indicates no usable skills."""
        with ThreadPoolExecutor(max_workers=self._concurrency) as pool:
            return {
                p.origin: ids
                for p, ids in zip(
                    self._peers, pool.map(self._discover, self._peers), strict=False
                )
            }

    def _quote(
        self, peer: Peer, proposal: Json, available: set[str]
    ) -> tuple[str, Json | None]:
        if peer.skills is not None and proposal["skill"] not in peer.skills:
            return "peer-policy", None
        if proposal["skill"] not in self._discover(peer):
            return "unavailable-or-unsupported", None
        try:
            msg = w.envelope(proposal)
            res = transport.request(
                peer.origin, self._timeout, w.encode(msg), peer.token
            )
            _, offer = w.unpack(res, reply_to=msg["message"]["messageId"])
            if offer["op"] == "decline":
                return "declined-" + offer["reason"], None
            _compatible(proposal, offer)
            allowed = (
                available
                if peer.context_keys is None
                else available.intersection(peer.context_keys)
            )
            if not allowed.issuperset(offer["requiredContext"]):
                return "context-denied", None
            return "eligible", offer
        except Exception:
            return "invalid-or-unreachable", None

    def delegate(
        self,
        skill: str,
        data: Json,
        *,
        memory: Json | None = None,
        policy: Policy = Policy(),
        approve: Callable[[Approval], bool] | None = None,
    ) -> Result:
        """Negotiate without values, commit to exactly one provider, never auto-failover."""
        proposal = policy.propose(skill)
        data = w.decode(w.encode(data))
        if memory is None:
            memory = {}
        if policy.effect == "write" and approve is None:
            raise ApprovalRequired("Explicit approval required")
        available = set(policy.allowed_context).intersection(memory)
        memory = w.decode(w.encode({key: memory[key] for key in available}))
        with ThreadPoolExecutor(max_workers=self._concurrency) as pool:
            quotes = list(
                pool.map(lambda p: self._quote(p, proposal, available), self._peers)
            )
        decisions = []
        ranked = []
        for i, (reason, offer) in enumerate(quotes):
            if offer is not None:
                if time.time() >= offer["expiresAt"]:
                    reason = "expired"
                else:
                    ranked.append(
                        (
                            len(offer["requiredContext"]),
                            offer["priceMicros"],
                            offer["retentionSeconds"],
                            offer["etaMs"],
                            i,
                        )
                    )
            decisions.append(Decision(self._peers[i].origin, reason))
        if not ranked:
            raise NoMatch(tuple(decisions))
        i = min(ranked)[-1]
        peer = self._peers[i]
        offer = quotes[i][1]
        assert offer is not None
        decisions[i] = Decision(peer.origin, "selected")
        context = {k: memory[k] for k in offer["requiredContext"]}
        msg = w.envelope(
            {
                "op": "accept",
                "offerId": offer["offerId"],
                "input": data,
                "context": context,
            }
        )
        # Freeze wire bytes BEFORE calling untrusted application/UI code.
        frozen = w.encode(msg)
        if approve is not None or policy.effect == "write":
            snapshot = w.decode(frozen)["message"]["parts"][0]["data"]
            review = Approval(
                peer.origin, deepcopy(offer), snapshot["input"], snapshot["context"]
            )
            if approve is None or approve(review) is not True:
                raise ApprovalRequired("Explicit approval missing or denied")
        self._claim(peer, proposal, offer)
        mid = msg["message"]["messageId"]
        try:
            response = transport.request(peer.origin, self._timeout, frozen, peer.token)
            _, reply = w.unpack(response, reply_to=mid)
            w.check(
                reply["op"] == "result"
                and all(
                    reply[k] == offer[k] for k in ("offerId", "skill", "priceMicros")
                )
            )
            return Result(reply["output"], peer.origin, offer, mid, tuple(decisions))
        except Exception:
            raise OutcomeUnknown(peer.origin, offer["offerId"], mid) from None
