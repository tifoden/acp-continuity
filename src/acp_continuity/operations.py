"""Opt-in, single-database operation guard for skills with input.operationId."""

from __future__ import annotations

import hmac
import json
import os
import sqlite3
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

from . import wire as w
from .provider import Skill, current_call
from .wire import Json

State = Literal["in_progress", "unknown", "completed", "not_applied"]


@dataclass(frozen=True)
class OperationStatus:
    state: State
    expires_at: int


class OperationBlocked(RuntimeError):
    """Local signal. The stock Provider masks handler exceptions on the wire."""


def new_operation_id(*, valid_for_s: int) -> str:
    """Mint once at the home and persist before the first delegation."""
    w.check(type(valid_for_s) is int and 0 < valid_for_s <= 2_147_483_647)
    return f"{int(time.time()) + valid_for_s}.{w.uid()}"


def _expires(operation_id: str) -> int:
    w.check(type(operation_id) is str and len(operation_id) <= 49)
    stamp, _, nonce = operation_id.partition(".")
    w.verify_uuid(nonce)
    w.check(stamp.isascii() and stamp.isdecimal() and not stamp.startswith("0"))
    return int(stamp)


def _connect(path: Path) -> sqlite3.Connection:
    # Never silently recreate an absent ledger, even between handler calls.
    return sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=10)


def _proof(secret: bytes) -> bytes:
    if type(secret) is not bytes or len(secret) < 32:
        raise ValueError("Supply a stable secret of at least 32 random bytes")
    return hmac.digest(secret, b"acp-operation-guard-v1", "sha256")


class OperationGuard:
    """Coordinate one provider's workers sharing a private local SQLite file."""

    @classmethod
    def create(cls, path: str | Path, *, secret: bytes) -> OperationGuard:
        """One-time provisioning. Refuse to replace any existing file."""
        proof = _proof(secret)
        file = Path(path).absolute()
        os.close(os.open(file, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600))
        with closing(_connect(file)) as db, db:
            db.execute("CREATE TABLE config(proof BLOB, high_water INTEGER)")
            db.execute(
                "CREATE TABLE operations(scope BLOB PRIMARY KEY, payload BLOB,"
                " state TEXT NOT NULL, expires INTEGER NOT NULL)"
            )
            db.execute("CREATE INDEX expiry ON operations(expires)")
            db.execute("INSERT INTO config VALUES (?, 0)", (proof,))
        return cls(file, secret=secret)

    def __init__(self, path: str | Path, *, secret: bytes):
        self._path = Path(path).absolute()
        self._proof = _proof(secret)
        self._secret = secret
        self.prune()

    @contextmanager
    def _transaction(self) -> Iterator[tuple[sqlite3.Connection, int]]:
        with closing(_connect(self._path)) as db, db:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA secure_delete=ON")
            db.execute("BEGIN IMMEDIATE")
            proof, high_water = db.execute(
                "SELECT proof, high_water FROM config"
            ).fetchone()
            if not hmac.compare_digest(proof, self._proof):
                raise ValueError("Operation guard secret does not match")
            # A clock rollback after pruning must never reopen a spent key.
            now = max(high_water, int(time.time()))
            db.execute("UPDATE config SET high_water=?", (now,))
            db.execute("DELETE FROM operations WHERE expires<=?", (now,))
            yield db, now

    def prune(self) -> None:
        """Remove expired records. Schedule this independently during idle periods."""
        with self._transaction():
            pass

    def _mac(self, purpose: bytes, *parts: object) -> bytes:
        raw = json.dumps(parts, sort_keys=True, allow_nan=False, separators=(",", ":"))
        return hmac.digest(self._secret, purpose + raw.encode(), "sha256")

    def _scope(self, principal: str, skill: str, operation_id: str) -> bytes:
        w.check(type(principal) is str and principal and w.valid_id(skill))
        _expires(operation_id)
        return self._mac(b"scope:", principal, skill, operation_id)

    def status(
        self, *, principal: str, skill: str, operation_id: str
    ) -> OperationStatus | None:
        """For trusted local code. Absence never proves the operation did not run."""
        scope = self._scope(principal, skill, operation_id)
        with self._transaction() as (db, _):
            row = db.execute(
                "SELECT state, expires FROM operations WHERE scope=?", (scope,)
            ).fetchone()
            return OperationStatus(*row) if row else None

    def _transition(self, scope: bytes, expected: State, outcome: State) -> None:
        with self._transaction() as (db, _):
            changed = db.execute(
                "UPDATE operations SET state=? WHERE scope=? AND state=?",
                (outcome, scope, expected),
            ).rowcount
        if changed != 1:
            raise OperationBlocked("Operation expired, missing or already changed")

    def resolve(
        self,
        *,
        principal: str,
        skill: str,
        operation_id: str,
        expected: Literal["in_progress", "unknown"],
        outcome: Literal["completed", "not_applied"],
    ) -> None:
        """Record an independently verified outcome after stopping affected workers."""
        w.check(expected in ("in_progress", "unknown"))
        w.check(outcome in ("completed", "not_applied"))
        self._transition(self._scope(principal, skill, operation_id), expected, outcome)

    def _claim(
        self, scope: bytes, payload: bytes, expires: int, retention: int
    ) -> None:
        with self._transaction() as (db, now):
            if not now < expires <= now + retention:
                reason = "Outside operation window"
            else:
                row = db.execute(
                    "SELECT payload, state FROM operations WHERE scope=?", (scope,)
                ).fetchone()
                if row is None:
                    db.execute(
                        "INSERT INTO operations VALUES (?, ?, 'in_progress', ?)",
                        (scope, payload, expires),
                    )
                    return
                reason = row[1] if hmac.compare_digest(row[0], payload) else "conflict"
        raise OperationBlocked(reason)

    def protect(self, skill: Skill) -> Skill:
        """Keep the original success contract. Suppress repeated execution."""
        w.check(skill.retention_s > 0)

        def guarded(data: Json, context: Json) -> Json:
            call = current_call()
            w.check(call.skill == skill.id)
            data = w.decode(w.encode(data))
            context = w.decode(w.encode(context))
            key = data.get("operationId")
            scope = self._scope(call.principal, call.skill, key)
            payload = self._mac(
                b"payload:",
                call.locale,
                skill.effect,
                skill.price_micros,
                data,
                context,
            )
            self._claim(scope, payload, _expires(key), skill.retention_s)
            # The claim has committed. No database lock spans the external call.
            try:
                output = skill.handler(data, context)
                result = w.envelope(
                    {
                        "op": "result",
                        "inReplyTo": call.message_id,
                        "offerId": call.offer_id,
                        "skill": skill.id,
                        "priceMicros": skill.price_micros,
                        "output": output,
                    }
                )
                w.encode(result)
            except BaseException:
                self._transition(scope, "in_progress", "unknown")
                raise
            self._transition(scope, "in_progress", "completed")
            return output

        return replace(skill, handler=guarded)
