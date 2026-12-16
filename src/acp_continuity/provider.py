"""Provider-side negotiation, one-shot execution, and account isolation."""

from __future__ import annotations

import hashlib
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from contextvars import ContextVar
from dataclasses import dataclass

from . import wire as w
from .wire import Json


@dataclass(frozen=True)
class Call:
    principal: str
    skill: str
    locale: str
    offer_id: str
    message_id: str


_call: ContextVar[Call] = ContextVar("acp_call")


def current_call() -> Call:
    """Local routing information for the active call, including a reconciliation key."""
    return _call.get()


def current_principal() -> str:
    """Provider-local account alias for this handler call. Never a bearer credential."""
    return current_call().principal


@dataclass(frozen=True)
class Skill:
    id: str
    description: str
    handler: Callable[[Json, Json], Json]
    locales: tuple[str, ...] = ("en",)
    required_context: tuple[str, ...] = ()
    effect: str = "read"
    price_micros: int = 0
    retention_s: int = 0
    eta_ms: int = 100

    def __post_init__(self):
        w.check(
            isinstance(self.description, str)
            and self.description
            and callable(self.handler)
            and self.locales
        )
        w.check(type(self.locales) is tuple and type(self.required_context) is tuple)
        w.keys(self.required_context)
        for locale in self.locales:
            w.validate(self.quote(w.uid(), locale, 1))

    def quote(self, mid: str, locale: str, expires: int) -> Json:
        return {
            "op": "offer",
            "inReplyTo": mid,
            "offerId": w.uid(),
            "skill": self.id,
            "locale": locale,
            "effect": self.effect,
            "priceMicros": self.price_micros,
            "retentionSeconds": self.retention_s,
            "etaMs": self.eta_ms,
            "requiredContext": list(self.required_context),
            "expiresAt": expires,
        }


class Refusal(Exception):
    def __init__(self, status: int, reason: str):
        super().__init__(reason)
        self.status, self.reason = status, reason


@dataclass(frozen=True)
class _Reservation:
    subject: str
    skill: Skill
    expires: int
    locale: str


def _digest(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


class Provider:
    """Thread-safe single-process service. Supply explicit grants for every write."""

    def __init__(
        self,
        name: str,
        skills: Iterable[Skill],
        tokens: Mapping[str, str],
        *,
        grants: Mapping[str, Iterable[str]] | None = None,
        ttl: int = 60,
        capacity: int = 4096,
    ):
        w.check(
            isinstance(name, str)
            and name
            and tokens
            and type(ttl) is int
            and 1 <= ttl <= 120
        )
        w.check(type(capacity) is int and capacity > 0)
        self.name = name
        self._skills: dict[str, Skill] = {}
        for skill in skills:
            w.check(skill.id not in self._skills)
            self._skills[skill.id] = skill
        w.check(self._skills)
        self._tokens: dict[bytes, str] = {}
        for token, subject in tokens.items():
            w.check(
                len(token) <= 4096
                and w.TOKEN.fullmatch(token)
                and isinstance(subject, str)
                and subject
            )
            self._tokens[_digest(token)] = subject
        reads = {s.id for s in self._skills.values() if s.effect == "read"}
        self._access = {
            subject: frozenset(reads if grants is None else grants.get(subject, ()))
            for subject in set(tokens.values())
        }
        for scope in self._access.values():
            w.check(scope <= self._skills.keys())
        self._ttl, self._capacity = ttl, capacity
        self._pending: dict[str, _Reservation] = {}
        self._lock = threading.Lock()

    def card(self, origin: str) -> Json:
        """Build from trusted deployment configuration, never a request Host header."""
        return {
            "name": self.name,
            "version": "0.2.0-draft.1",
            "description": "Delegation through ACP Continuity",
            "supportedInterfaces": [
                {
                    "url": origin + "/acp",
                    "protocolBinding": "HTTP+JSON",
                    "protocolVersion": "1.0",
                }
            ],
            "capabilities": {
                "extensions": [
                    {"uri": w.EXT, "required": True, "params": {"version": w.VERSION}}
                ]
            },
            "securitySchemes": {
                "access": {"httpAuthSecurityScheme": {"scheme": "Bearer"}}
            },
            "securityRequirements": [{"schemes": {"access": {"list": []}}}],
            "defaultInputModes": ["application/json"],
            "defaultOutputModes": ["application/json"],
            "skills": [
                {
                    "id": s.id,
                    "name": s.id,
                    "description": s.description,
                    "tags": [s.effect, *s.locales],
                }
                for s in self._skills.values()
            ],
        }

    def authenticate(self, header: str) -> str:
        method, _, token = header.partition(" ")
        if method.lower() == "bearer" and w.TOKEN.fullmatch(token):
            principal = self._tokens.get(_digest(token))
            if principal is not None:
                return principal
        raise Refusal(401, "UNAUTHENTICATED")

    def _negotiate(self, account: str, mid: str, p: Json) -> Json:
        def decline(reason: str):
            return {"op": "decline", "inReplyTo": mid, "reason": reason}

        skill = self._skills.get(p["skill"])
        if not skill or skill.id not in self._access[account]:
            return decline("skill")
        for mismatch, reason in (
            (p["locale"] not in skill.locales, "locale"),
            (p["effect"] != skill.effect, "effect"),
            (p["maxPriceMicros"] < skill.price_micros, "price"),
            (p["maxRetentionSeconds"] < skill.retention_s, "retention"),
            (p["maxEtaMs"] < skill.eta_ms, "latency"),
        ):
            if mismatch:
                return decline(reason)
        with self._lock:
            now = int(time.time())
            if len(self._pending) >= self._capacity:
                self._pending = {
                    k: v for k, v in self._pending.items() if v.expires > now
                }
            if len(self._pending) >= self._capacity:
                return decline("busy")
            offer = skill.quote(mid, p["locale"], now + self._ttl)
            self._pending[offer["offerId"]] = _Reservation(
                account, skill, offer["expiresAt"], p["locale"]
            )
            return offer

    def _execute(self, account: str, mid: str, accept: Json) -> Json:
        oid = accept["offerId"]
        with self._lock:
            req = self._pending.get(oid)
            if req is None or req.subject != account:
                raise Refusal(404, "OFFER_UNAVAILABLE")
            if req.expires <= time.time():
                del self._pending[oid]
                raise Refusal(404, "OFFER_UNAVAILABLE")
            skill = req.skill
            w.check(accept["context"].keys() == set(skill.required_context))
            # Claim before dispatch. No duplicate execution and no cached user content.
            del self._pending[oid]
        local = _call.set(Call(account, skill.id, req.locale, oid, mid))
        try:
            output = skill.handler(accept["input"], accept["context"])
            result = {
                "op": "result",
                "inReplyTo": mid,
                "offerId": oid,
                "skill": skill.id,
                "priceMicros": skill.price_micros,
                "output": output,
            }
            w.encode(w.envelope(result))
            return result
        except Exception:
            raise Refusal(502, "EXECUTION_FAILED") from None
        finally:
            _call.reset(local)

    def dispatch(self, authorization: str, request: Json) -> Json:
        """Application entry point for trusted HTTP bindings after transport checks."""
        account = self.authenticate(authorization)
        mid, p = w.unpack(request)
        if p["op"] == "propose":
            return w.envelope(self._negotiate(account, mid, p))
        return w.envelope(self._execute(account, mid, p))
