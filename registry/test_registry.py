"""Offline registry acceptance tests. No credentials, live origins or DNS required."""

from __future__ import annotations

import contextlib
import hashlib
import http.client
import io
import json
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from email.message import Message
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [str(ROOT), str(ROOT.parent / "src")]
import manage

from acp_continuity import Peer
from acp_continuity import registry as r
from acp_continuity import wire as w

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=UTC)
SKILL = "acp.continuity.answer.v1"
ORIGIN = "https://library.example.org"
DIGEST = "b09c5cd0567d954fae5b693d5dbc77f4daa23fc2410fcacd03f83711d506d0eb"
DEEP = b'{"entries":' + b"[" * 10000 + b"]" * 10000 + b"}"


def day(age):
    return (NOW.date() - timedelta(days=age)).isoformat()


def catalog(*entries, age=0):
    return {
        "format": r.FORMAT,
        "wire": "0.1",
        "entries": list(entries),
        "reviewed": {
            e["id"]: {"sha256": r.digest(e), "checked": day(age)}
            for e in entries
            if e["kind"] == "provider"
        },
    }


def response(doc, status=200, mime="application/json"):
    raw = doc if isinstance(doc, bytes) else w.encode(doc)
    res = MagicMock()
    res.__enter__.return_value = res
    res.status = status
    res.headers = Message()
    res.headers["Content-Type"] = mime
    res.headers["Content-Length"] = str(len(raw))
    res.length = len(raw)
    res.read.side_effect = io.BytesIO(raw).read
    res.getheader.side_effect = res.headers.get
    return res


def http_response(headers, body):
    """Exercise the standard HTTP parser with duplicate fields and no network."""
    socket = MagicMock()
    raw = "HTTP/1.1 200 OK\r\n" + "\r\n".join(headers) + "\r\n\r\n"
    socket.makefile.return_value = io.BytesIO(raw.encode("ascii") + body)
    result = http.client.HTTPResponse(socket)
    result.begin()
    return result


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch(
                "socket.create_connection",
                side_effect=AssertionError("network disabled"),
            )
        )
        for module in (r, manage):
            clock = self.enterContext(patch.object(module, "datetime", wraps=datetime))
            clock.now.return_value = NOW
        self.entry = w.decode((ROOT / "example.json").read_bytes())
        self.atlas = w.decode((ROOT / "entries" / "atlas.json").read_bytes())
        self.proof = {"registry": r.FORMAT, "id": self.entry["id"], "sha256": DIGEST}
        self.card = w.decode(
            (ROOT.parent / "spec" / "fixtures" / "card.json").read_bytes()
        )
        self.card["supportedInterfaces"][0]["url"] = ORIGIN + "/acp"
        self.card["skills"][0]["id"] = SKILL

    def test_entry_digest_and_key_order(self):
        r.validate_entry(self.entry)
        self.assertEqual(r.digest(self.entry), DIGEST)
        self.assertEqual(r.digest(dict(reversed(self.entry.items()))), DIGEST)
        self.entry["skills"][0]["locales"].reverse()
        self.assertNotEqual(r.digest(self.entry), DIGEST)

    def test_entry_boundaries(self):
        skill = self.entry["skills"][0]
        for edit in [
            {"name": " bad "},
            {"name": "line\nbreak"},
            {"name": "x" * 81},
            {"id": "A"},
            {"kind": "verified"},
            {"token": "forbidden"},
            {"skills": []},
            {"skills": [skill, {**skill, "priceMicros": 2}]},
        ]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                r.validate_entry({**self.entry, **edit})
        for edit in [
            {"id": "lookup"},
            {"id": SKILL + "\n"},
            {"effect": "admin"},
            {"locales": []},
            {"locales": ["en", "en"]},
            {"locales": ["en-us"]},
            {"context": ["secret", "secret"]},
            {"context": ["x"] * 33},
            {"context": ["invalid key"]},
            {"priceMicros": True},
            {"priceMicros": -1},
            {"etaMs": 2147483648},
            {"credential": "no"},
        ]:
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                r.validate_entry({**self.entry, "skills": [{**skill, **edit}]})

    def test_provider_origin_and_sandbox_binding(self):
        for origin in [
            "http://library.example.org",
            ORIGIN + "/",
            ORIGIN + ":443",
            ORIGIN + "?x",
            "https://127.0.0.1",
            "https://user@library.example.org",
            "https://atlas.example",
            "https://catalog.local",
            "https://x.invalid",
            "https://x.test",
            "https://x.localhost",
        ]:
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                r.validate_entry({**self.entry, "origin": origin})
        with self.assertRaises(ValueError):
            r.validate_entry({**self.atlas, "origin": "https://index.example"})
        r.validate_entry({**self.entry, "origin": ORIGIN + ":8443"})

    def test_sandbox_never_becomes_a_linked_destination(self):
        c = catalog(self.atlas)
        skill = self.atlas["skills"][0]["id"]
        self.assertEqual(r.search(c, skill, "en"), [])
        self.assertEqual(r.search(c, skill, "en", sandbox=True), [self.atlas])
        local = Peer(self.atlas["origin"], "test-only-sandbox-key", (skill,))
        self.assertEqual(r.candidates(c, [local], skill, "en"), [])

    def test_review_expires_on_day_ninety_utc(self):
        for age in [0, 89, 90, 91]:
            c = catalog(self.entry, age=age)
            r.verify_catalog(c)
            with self.subTest(age=age):
                self.assertEqual(
                    r.search(c, SKILL, "en"), [self.entry] if age < 90 else []
                )
                p = Peer(ORIGIN, "test-only-library-key", (SKILL,))
                self.assertEqual(
                    r.candidates(c, [p], SKILL, "en"), [p] if age < 90 else []
                )

    def test_duplicate_ids_origins_or_unknown_version_fail_closed(self):
        for other in [
            {**self.entry, "id": "other"},
            {**self.entry, "origin": "https://other.example.org"},
        ]:
            with self.assertRaises(ValueError):
                r.verify_catalog(catalog(self.entry, other))
        for change in [{"wire": "0.2"}, {"format": "unknown"}, {"other": "field"}]:
            with self.assertRaises(ValueError):
                r.verify_catalog({**catalog(self.entry), **change})

    def test_tampering_invalidates_review(self):
        for key, value in [
            ("origin", "https://other.example.org"),
            ("name", "Changed"),
        ]:
            c = catalog(deepcopy(self.entry))
            c["entries"][0][key] = value
            with self.assertRaises(ValueError):
                r.search(c, SKILL, "en")
        c = catalog(deepcopy(self.entry))
        c["entries"][0]["skills"][0]["priceMicros"] = 1000
        with self.assertRaises(ValueError):
            r.verify_catalog(c)

    def test_missing_extra_future_and_malformed_reviews(self):
        c = catalog(self.entry)
        key = self.entry["id"]
        valid = c["reviewed"][key]
        for reviews in [
            {},
            {key: valid, "extra": valid},
            {key: {**valid, "checked": day(-1)}},
            {key: {**valid, "checked": "2026-02-30"}},
            {key: {**valid, "checked": "20260101"}},
            {key: {**valid, "sha256": "0" * 64}},
            {key: {**valid, "sig": "forbidden"}},
        ]:
            with self.subTest(reviews=reviews), self.assertRaises(ValueError):
                r.verify_catalog({**c, "reviewed": reviews})

    def test_search_exact_contract_locale_and_effect(self):
        c = catalog(self.entry)
        self.assertEqual(r.search(c, SKILL, "ko"), [self.entry])
        self.assertEqual(r.search(c, SKILL, "ko-KR"), [])
        self.assertEqual(r.search(c, SKILL, "en", "write"), [])
        self.assertEqual(r.search(c, SKILL.replace(".v1", ".v2"), "en"), [])

    def test_candidates_only_narrow_explicit_home_grants(self):
        second = {**self.entry, "origin": "https://other.example.org", "id": "other"}
        c = catalog(self.entry, second)
        a = Peer(ORIGIN, "test-only-library-key", (SKILL,), ())
        b = Peer(second["origin"], "test-only-other-key", (SKILL,), ("regionHint",))
        self.assertEqual(r.candidates(c, [], SKILL, "en"), [])
        for skills in (None, (), ("org.example.lookup.v1",)):
            blocked = Peer(ORIGIN, "test-only-blocked-key", skills)
            self.assertEqual(r.candidates(c, [blocked], SKILL, "en"), [])
        unlisted = Peer(
            "https://unknown.example.org", "test-only-unknown-key", (SKILL,)
        )
        selected = r.candidates(c, [b, unlisted, a], SKILL, "en")
        self.assertEqual(selected, [b, a])
        self.assertIs(selected[1], a)
        self.assertEqual(selected[1].context_keys, ())

    def test_catalog_file_pin_and_byte_tamper(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.json"
            raw = w.encode(catalog(self.entry))
            path.write_bytes(raw)
            argv = [
                "registry",
                str(path),
                "--sha256",
                hashlib.sha256(raw).hexdigest(),
                "--skill",
                SKILL,
            ]
            with (
                patch.object(sys, "argv", argv),
                contextlib.redirect_stdout(io.StringIO()) as stdout,
            ):
                r.main()
            self.assertEqual(json.loads(stdout.getvalue()), [self.entry])
            path.write_bytes(raw + b"\n")
            with (
                patch.object(sys, "argv", argv),
                contextlib.redirect_stderr(io.StringIO()),
                self.assertRaises(SystemExit) as error,
            ):
                r.main()
            self.assertEqual(error.exception.code, 2)

    def test_deterministic_assembly_checks_filenames_and_reviews(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(manage, "ROOT", Path(tmp)),
        ):
            folder = Path(tmp) / "entries"
            folder.mkdir()
            (Path(tmp) / "reviews.json").write_bytes(
                w.encode(catalog(self.entry)["reviewed"])
            )
            file = folder / "library-guide.json"
            file.write_bytes(w.encode(self.entry))
            self.assertEqual(w.decode(manage.assemble()), catalog(self.entry))
            file.rename(folder / "alias.json")
            with self.assertRaises(ValueError):
                manage.assemble()

    def test_deep_catalog_reports_cli_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.json"
            path.write_bytes(DEEP)
            with (
                patch.object(sys, "argv", ["registry", str(path)]),
                contextlib.redirect_stderr(io.StringIO()) as stderr,
                self.assertRaises(SystemExit) as error,
            ):
                r.main()
            self.assertEqual(error.exception.code, 2)
            self.assertIn("invalid catalog", stderr.getvalue())

    def test_review_requires_exact_approved_origin(self):
        with patch("http.client.HTTPSConnection") as connect:
            for entry, origin in [
                (self.entry, "https://other.example.org"),
                (self.atlas, self.atlas["origin"]),
            ]:
                with self.assertRaises(ValueError):
                    manage.review(entry, origin)
            connect.assert_not_called()

    def test_review_fetches_proof_and_same_origin_card_anonymously(self):
        proof, card = MagicMock(), MagicMock()
        proof.getresponse.return_value = response(self.proof)
        card.getresponse.return_value = response(self.card)
        with patch("http.client.HTTPSConnection", side_effect=[proof, card]) as connect:
            self.assertEqual(
                manage.review(self.entry, ORIGIN), {"sha256": DIGEST, "checked": day(0)}
            )
        self.assertEqual(connect.call_count, 2)
        for call in connect.call_args_list:
            self.assertEqual(call.args[0], "library.example.org")
        for conn, path in [
            (proof, "/.well-known/acp-continuity.json"),
            (card, "/.well-known/agent-card.json"),
        ]:
            conn.request.assert_called_once_with(
                "GET", path, headers={"Accept": "application/json"}
            )
            conn.close.assert_called_once()

    def test_bad_proof_stops_before_card_fetch(self):
        for bad in [
            response({**self.proof, "sha256": "0" * 64}),
            response({**self.proof, "id": "other"}),
            response({**self.proof, "registry": "unknown"}),
            response(self.proof, status=307),
            response(self.proof, mime="text/plain"),
            response(b'{"a":0,"a":1}'),
            response(DEEP),
        ]:
            with patch("http.client.HTTPSConnection") as connect:
                connect.return_value.getresponse.return_value = bad
                with self.assertRaises(ValueError):
                    manage.review(self.entry, ORIGIN)
                self.assertEqual(connect.call_count, 1)

    def test_ambiguous_or_truncated_proof_stops_before_card_fetch(self):
        raw = w.encode(self.proof)
        size = len(raw)
        length = f"Content-Length: {size}"
        mime = "Content-Type: application/json"
        for fields in [
            [mime, length],
            ["content-type: text/html", length],
            ["Content-Encoding: gzip", length],
            ["Content-Encoding: identity", "content-encoding: identity", length],
            [length, length],
            [length, "content-length: 3"],
            [f"Content-Length: {size}, {size}"],
            [f"Content-Length: +{size}"],
            [f"Content-Length: {size + 1}"],
            [f"Content-Length: {size - 1}"],
            [f"Content-Length: {w.LIMIT + 1}"],
            [length, "Transfer-Encoding: chunked"],
        ]:
            with self.subTest(fields=fields), patch("http.client.HTTPSConnection") as connect:
                conn = connect.return_value
                conn.getresponse.return_value = http_response([mime, *fields], raw)
                with self.assertRaises(ValueError):
                    manage.review(self.entry, ORIGIN)
                self.assertEqual(connect.call_count, 1)
                conn.close.assert_called_once()

    def test_chunked_proof_without_length(self):
        raw = w.encode(self.proof)
        headers = [
            "Content-Type: application/json; charset=utf-8",
            "Content-Encoding: identity",
            "Transfer-Encoding: chunked",
        ]
        body = f"{len(raw):x}\r\n".encode("ascii") + raw + b"\r\n0\r\n\r\n"
        with http_response(headers, body) as res:
            self.assertEqual(manage.read_proof(res), self.proof)

    def test_verified_proof_still_requires_matching_card(self):
        for bad in [
            {**self.card, "skills": [{"id": "org.example.other.v1"}]},
            {**self.card, "capabilities": {"extensions": []}},
            {
                **self.card,
                "supportedInterfaces": [
                    {
                        "protocolBinding": "HTTP+JSON",
                        "protocolVersion": "1.0",
                        "url": "https://other.example.org/acp",
                    }
                ],
            },
        ]:
            with patch("http.client.HTTPSConnection") as connect:
                connect.return_value.getresponse.side_effect = [
                    response(self.proof),
                    response(bad),
                ]
                with self.assertRaises(ValueError):
                    manage.review(self.entry, ORIGIN)


if __name__ == "__main__":
    unittest.main()
