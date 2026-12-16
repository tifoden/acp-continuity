"""Personal ACP Connect mailbox. All state is private to one relay process.

Each bot has a loopback ACP provider for a single-purpose write contract per
domain. It issues a ticket synchronously. The host commits a mailbox entry
only on a verified ticket. Claiming the question, returning a later answer
and cancellation are *application* operations, not ACP 0.1 wire extensions.
No provider here claims that the account itself speaks ACP or quotes a price,
retention period or completion time for an external bot.

Authenticate the caller before passing an actor. Treat request IDs as opaque,
non-sensitive retry keys. They deduplicate requests for the lifetime of a job,
including cancellations, not across process restarts. A sender is authorized
to use the configured domains. Use require_approval=True for bot submissions.
An owner submit (or a trusted submit with approval disabled) requires the
calling UI to have authorized the exact question, target and lifetime.
"""

from __future__ import annotations

import hmac
import re
import secrets
import sys
import threading
import time
from contextlib import ExitStack
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from acp_continuity import (
    Approval,
    OutcomeUnknown,
    Peer,
    Policy,
    Provider,
    Router,
    Skill,
    current_call,
    serve,
)
from acp_continuity.wire import uid, verify_uuid


class RelayError(ValueError):
    """A client-safe failure. Never include submitted content in the message."""


_NAME = re.compile(r"[a-z][a-z0-9_-]{0,31}")
_KEY = re.compile(r"[a-zA-Z0-9._:-]{1,128}")
_CAPACITY = 512


def _require(ok: object, message: str = "Invalid request.") -> None:
    if not ok:
        raise RelayError(message)


def _text(value: str, limit: int) -> None:
    _require(isinstance(value, str) and 0 < len(value) <= limit and value.strip())
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise RelayError("Invalid text.") from None


def _skill(domain: str) -> str:
    return f"io.github.tifoden.connect.{domain}.enqueue.v1"


def _mailbox(recipient: str, domain: str, ttl: int) -> Skill:
    # Local write. Only the selected provider receives the exact question.
    # The ticket binds this recipient to the authenticated sender and job.
    def issue(data: dict, context: dict) -> dict:
        _require(not context and set(data) == {"jobId", "question", "expiresAt"})
        verify_uuid(data["jobId"])
        _text(data["question"], 4000)
        _require(type(data["expiresAt"]) in (float, int))
        now = time.time()
        _require(now < data["expiresAt"] <= now + ttl)
        call = current_call()
        _require(call.principal != recipient)
        return {
            "jobId": data["jobId"],
            "sender": call.principal,
            "recipient": recipient,
            "ticket": call.message_id,
        }

    return Skill(
        _skill(domain),
        "Issue a local mailbox ticket",
        issue,
        effect="write",
        retention_s=ttl,
        eta_ms=100,
    )


@dataclass
class _Job:
    sender: str
    recipient: str
    domain: str
    request_id: str
    created_at: float
    expires_at: float
    deadline: float
    fingerprint: bytes = field(repr=False)
    question: str | None = field(repr=False)
    answer: str | None = field(default=None, repr=False)
    id: str = field(default_factory=uid)
    status: str = "pending"
    receipt: tuple[str, str, str] | None = None
    unconfirmed: tuple[str, str, str] | None = None

    def metadata(self, actor: str) -> dict:
        # Only the relay-generated job ID crosses the sender/recipient boundary.
        # The caller's retry key can contain arbitrary text the owner never saw.
        data = {
            "id": self.id,
            "sender": self.sender,
            "recipient": self.recipient,
            "domain": self.domain,
            "status": self.status,
            "created_at": self.created_at,
            "expires_at": self.expires_at,
        }
        if actor in ("owner", self.sender):
            data["request_id"] = self.request_id
        return data

    def discard(self, status: str) -> None:
        self.question = self.answer = None
        self.status = status


class Relay:
    """One owner's bounded in-memory queue with one consumer per job."""

    def __init__(self, agents: dict, *, ttl: int = 900, require_approval: bool = False):
        _require(isinstance(agents, dict) and 1 <= len(agents) <= 32)
        _require(type(ttl) is int and 1 <= ttl <= 86400)
        _require(type(require_approval) is bool)
        self.agents = {}
        for actor, domains in agents.items():
            _require(
                isinstance(actor, str) and _NAME.fullmatch(actor) and actor != "owner"
            )
            _require(isinstance(domains, (list, tuple)) and 1 <= len(domains) <= 32)
            _require(all(isinstance(d, str) and _NAME.fullmatch(d) for d in domains))
            _require(len(set(domains)) == len(domains))
            self.agents[actor] = tuple(domains)
        self.ttl = ttl
        self.require_approval = require_approval
        self._secret = secrets.token_bytes(32)
        self._jobs: dict[str, _Job] = {}
        self._condition = threading.Condition()
        self._closed = False
        self._peers: dict[str, dict[str, Peer]] = {}
        self._servers = ExitStack()
        try:
            for recipient, domains in self.agents.items():
                skills = [_mailbox(recipient, domain, ttl) for domain in domains]
                roles = tuple(a for a in (*self.agents, "owner") if a != recipient)
                tokens = {secrets.token_urlsafe(32): a for a in roles}
                grants = {a: tuple(s.id for s in skills) for a in roles}
                provider = Provider("Personal inbox", skills, tokens, grants=grants)
                origin = self._servers.enter_context(serve(provider))
                self._peers[recipient] = {
                    a: Peer(origin, key, skills=grants[a], context_keys=())
                    for key, a in tokens.items()
                }
            self._sweeper = threading.Thread(target=self._sweep, daemon=True)
            self._sweeper.start()
        except BaseException:
            self._servers.close()
            raise

    def close(self) -> None:
        with self._condition:
            if self._closed:
                return
            self._closed = True
            self._jobs.clear()
            self._peers.clear()
            self._condition.notify_all()
        self._sweeper.join()
        self._servers.close()

    def _expire(self) -> float | None:
        # Enforce expiry even without incoming traffic. A backwards wall clock
        # adjustment may not extend the time we hold a question or answer.
        wall, now = time.time(), time.monotonic()
        delay = None
        for job in self._jobs.values():
            if job.status in ("cancelled", "expired"):
                continue
            left = min(job.deadline - now, job.expires_at - wall)
            if left <= 0:
                job.discard("expired")
            elif delay is None or left < delay:
                delay = left
        return delay

    def _sweep(self) -> None:
        with self._condition:
            while not self._closed:
                self._condition.wait(self._expire())

    def _check(self, actor: str) -> None:
        _require(not self._closed, "Relay closed.")
        _require(
            isinstance(actor, str) and (actor == "owner" or actor in self.agents),
            "Unknown actor.",
        )
        self._expire()

    def _lookup(self, actor: str, job_id: str) -> _Job:
        self._check(actor)
        _require(isinstance(job_id, str) and job_id in self._jobs, "Job unavailable.")
        return self._jobs[job_id]

    def _candidates(self, actor: str, domain: str) -> list[str]:
        _require(isinstance(domain, str) and _NAME.fullmatch(domain))
        choices = [
            a for a, domains in self.agents.items() if a != actor and domain in domains
        ]
        _require(choices, "No matching recipient.")
        return choices

    def target(self, actor: str, domain: str) -> str:
        with self._condition:
            self._check(actor)
            return self._candidates(actor, domain)[0]

    def _dispatch(self, job: _Job, actor: str) -> dict:
        # The lock covers admission through ticket verification. A local ACP
        # handler only issues a ticket and never enters the relay lock.
        peers = self._peers[job.recipient]
        expected = peers[job.sender].origin
        pool = [
            self._peers[a][job.sender] for a in self._candidates(job.sender, job.domain)
        ]
        skill = _skill(job.domain)
        payload = {
            "jobId": job.id,
            "question": job.question,
            "expiresAt": job.expires_at,
        }

        def authorized(review: Approval) -> bool:
            return (
                review.provider == expected
                and review.input == payload
                and not review.context
                and review.offer["skill"] == skill
                and review.offer["effect"] == "write"
                and review.offer["retentionSeconds"] == self.ttl
                and review.offer["priceMicros"] == 0
                and job.status == "pending"
                and time.monotonic() < job.deadline
                and time.time() < job.expires_at
            )

        try:
            result = Router(pool, allow_loopback=True, timeout=3).delegate(
                skill,
                payload,
                policy=Policy(effect="write", max_retention_s=self.ttl),
                approve=authorized,
            )
            ticket = {
                "jobId": job.id,
                "sender": job.sender,
                "recipient": job.recipient,
                "ticket": result.message_id,
            }
            if result.provider != expected or result.output != ticket:
                raise OutcomeUnknown(
                    result.provider, result.offer["offerId"], result.message_id
                )
        except (ValueError, RuntimeError, OSError, KeyError, TypeError) as exc:
            # An ambiguous local ticket never publishes a job. Keep the retry
            # key and reconciliation IDs. Never try a second destination.
            if isinstance(exc, OutcomeUnknown):
                job.unconfirmed = (exc.provider, exc.offer_id, exc.message_id)
            job.discard("cancelled")
            raise RelayError(
                "No job released. Check the relay before sending again."
            ) from None
        self._expire()
        _require(job.status == "pending", "Job expired.")
        job.receipt = (result.provider, result.offer["offerId"], result.message_id)
        job.status = "queued"
        return job.metadata(actor)

    def submit(
        self, actor: str, domain: str, question: str, request_id: str
    ) -> tuple[dict, bool]:
        with self._condition:
            self._check(actor)
            _text(question, 4000)
            _require(isinstance(request_id, str) and _KEY.fullmatch(request_id))
            recipient = self._candidates(actor, domain)[0]
            digest = hmac.digest(self._secret, question.encode("utf-8"), "sha256")
            for old in self._jobs.values():
                if old.sender == actor and old.request_id == request_id:
                    _require(
                        old.domain == domain
                        and hmac.compare_digest(old.fingerprint, digest),
                        "Request ID conflict.",
                    )
                    return old.metadata(actor), False
            now = time.time()
            if len(self._jobs) >= _CAPACITY:
                # Never evict an unexpired retry key, including cancelled jobs.
                evict = next(
                    (k for k, j in self._jobs.items() if j.expires_at <= now), None
                )
                _require(evict is not None, "Mailbox full.")
                del self._jobs[evict]
            job = _Job(
                actor,
                recipient,
                domain,
                request_id,
                now,
                now + self.ttl,
                time.monotonic() + self.ttl,
                digest,
                question,
            )
            self._jobs[job.id] = job
            self._condition.notify_all()
            if self.require_approval and actor != "owner":
                return job.metadata(actor), True
            return self._dispatch(job, actor), True

    def approve(self, actor: str, job_id: str) -> dict:
        with self._condition:
            job = self._lookup(actor, job_id)
            _require(actor == "owner" and job.status == "pending", "Job unavailable.")
            return self._dispatch(job, actor)

    def claim(self, actor: str, job_id: str | None = None) -> dict | None:
        with self._condition:
            self._check(actor)
            _require(actor != "owner", "No inbox for owner.")
            _require(job_id is None or isinstance(job_id, str))
            for job in self._jobs.values():
                if job_id is not None and job_id != job.id:
                    continue
                if job.recipient == actor and job.status == "queued":
                    job.status = "claimed"
                    return {**job.metadata(actor), "question": job.question}
            return None

    def complete(self, actor: str, job_id: str, answer: str) -> dict:
        with self._condition:
            job = self._lookup(actor, job_id)
            _require(
                job.recipient == actor and job.status == "claimed", "Job unavailable."
            )
            _text(answer, 16000)
            job.answer = answer
            job.status = "completed"
            return job.metadata(actor)

    def result(self, actor: str, job_id: str) -> dict:
        with self._condition:
            job = self._lookup(actor, job_id)
            _require(actor in ("owner", job.sender), "Job unavailable.")
            result = job.metadata(actor)
            if actor == "owner" and job.question is not None:
                result["question"] = job.question
            if job.status == "completed":
                result["answer"] = job.answer
            return result

    def cancel(self, actor: str, job_id: str) -> dict:
        with self._condition:
            job = self._lookup(actor, job_id)
            _require(
                actor in ("owner", job.sender)
                and job.status in ("pending", "queued", "claimed"),
                "Job unavailable.",
            )
            job.discard("cancelled")
            return job.metadata(actor)

    def list_jobs(self, actor: str) -> list[dict]:
        with self._condition:
            self._check(actor)
            return [
                job.metadata(actor)
                for job in reversed(self._jobs.values())
                if actor in ("owner", job.sender)
                or (job.receipt is not None and actor == job.recipient)
            ]
