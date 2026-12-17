"""Application-level validation and proposal disclosure over loopback."""

import secrets
import unittest
from contextlib import ExitStack
from unittest.mock import Mock, patch

from acp_continuity import (
    ApprovalRequired,
    NoMatch,
    OutcomeUnknown,
    Peer,
    Policy,
    ProtocolError,
    Provider,
    Router,
    Skill,
    serve,
    transport,
)
from acp_continuity import wire as w
from examples.contracts.catalog import (
    BANDS,
    BATCH,
    GENERAL,
    SMALL,
    Disclosure,
    demo,
    inventory_skills,
    lookup,
)


def stock(skus):
    return {"availability": dict.fromkeys(skus, True)}


def items(n):
    return {"skus": [f"PART-{i}" for i in range(n)]}


class InventoryContracts(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.sent = []
        send = transport.request

        def record(origin, timeout, body=None, token=""):
            if body is not None:
                _, payload = w.unpack(w.decode(body))
                self.sent.append((origin, payload))
            return send(origin, timeout, body, token)

        self.network = self.stack.enter_context(
            patch.object(transport, "request", side_effect=record)
        )

    def peer(self, skills=None):
        token = secrets.token_urlsafe(32)
        provider = Provider(
            "Store", skills or inventory_skills(stock), {token: "buyer"}
        )
        return Peer(self.stack.enter_context(serve(provider)), token)

    def test_offline_demo(self):
        result = demo()
        self.assertEqual(result.offer["skill"], SMALL)
        self.assertEqual(
            result.output, {"availability": {"COAT-1": True, "HAT-2": False}}
        )

    def test_invalid_input_rejected_before_discovery_or_consent(self):
        peer = self.peer()
        consent = Mock(return_value=True)
        for bad in [
            items(0),
            items(65),
            {"skus": ["AB", "AB"]},
            {"skus": ["AB\n"]},
            {"skus": ["x" * 33]},
            {"skus": [True]},
            {"skus": "AA"},
            {"skus": ["AB"], "private": "extra"},
        ]:
            with self.subTest(request=bad), self.assertRaises(ProtocolError):
                lookup(
                    [peer],
                    bad,
                    approve=consent,
                    share_band=consent,
                    allow_loopback=True,
                )
        consent.assert_not_called()
        self.network.assert_not_called()

    def test_absent_consent_uses_same_generic_proposal_across_sizes(self):
        peer = self.peer()
        for n in (1, 64):
            lookup([peer], items(n), approve=lambda _: True, allow_loopback=True)
        proposals = [p for _, p in self.sent if p["op"] == "propose"]
        self.assertEqual(proposals, [Policy().propose(GENERAL)] * 2)

    def test_consent_is_specific_and_precedes_discovery(self):
        peers = (self.peer(), self.peer())
        origins = tuple(p.origin for p in peers)
        for n, band in [(1, SMALL), (8, SMALL), (9, BATCH), (64, BATCH)]:
            self.sent.clear()
            request = items(n)

            def consent(hint, band=band, request=request):
                self.assertEqual(self.sent, [])
                self.assertEqual(hint, Disclosure(band, *BANDS[band], origins))
                # A mutation after review must not alter the frozen request.
                request["skus"].append("EXTRA")
                return True

            result = lookup(
                peers,
                request,
                approve=lambda a, n=n: a.input == items(n),
                share_band=consent,
                allow_loopback=True,
            )
            self.assertEqual(result.output, stock(items(n)["skus"]))
            proposals = [(origin, p) for origin, p in self.sent if p["op"] == "propose"]
            self.assertCountEqual(
                proposals, [(o, Policy().propose(band)) for o in origins]
            )
            accepts = [
                (o, p["input"], p["context"])
                for o, p in self.sent
                if p["op"] == "accept"
            ]
            self.assertEqual(accepts, [(result.provider, items(n), {})])

    def test_declines_at_either_boundary(self):
        peer = self.peer()
        for response in (False, 1):
            with self.assertRaises(ApprovalRequired):
                lookup(
                    [peer],
                    items(3),
                    approve=lambda _: True,
                    share_band=lambda _, response=response: response,
                    allow_loopback=True,
                )
        self.network.assert_not_called()
        with self.assertRaises(ApprovalRequired):
            lookup(
                [peer],
                items(3),
                approve=lambda _: False,
                share_band=lambda _: True,
                allow_loopback=True,
            )
        self.assertEqual(self.sent, [(peer.origin, Policy().propose(SMALL))])

    def test_provider_rechecks_band_even_if_home_is_bypassed(self):
        connector = Mock(side_effect=stock)
        peer = self.peer(inventory_skills(connector))
        home = Router([peer], allow_loopback=True)
        for skill, bad in [
            (BATCH, items(8)),
            (SMALL, items(9)),
            (GENERAL, {"skus": ["AB", "AB"]}),
        ]:
            with self.assertRaises(OutcomeUnknown):
                home.delegate(skill, bad)
        connector.assert_not_called()

    def test_provider_rejects_malformed_connector_results(self):
        for bad in [
            {"availability": {"AB": 1}},
            {"availability": {"CD": True}},
            {"availability": {"AB": True, "CD": False}},
            {"availability": {"AB": True}, "debug": 1},
            {},
        ]:
            skill = inventory_skills(lambda _, bad=bad: bad)[0]
            with self.assertRaises(ProtocolError):
                skill.handler({"skus": ["AB"]}, {})

    def test_home_quarantines_wire_valid_but_mismatched_result(self):
        peer = self.peer([Skill(GENERAL, "Untrusted", lambda *_: stock(["WRONG"]))])
        with self.assertRaises(OutcomeUnknown) as error:
            lookup([peer], items(1), approve=lambda _: True, allow_loopback=True)
        self.assertEqual(error.exception.provider, peer.origin)
        self.assertEqual([p["op"] for _, p in self.sent], ["propose", "accept"])
        self.assertEqual(error.exception.offer_id, self.sent[-1][1]["offerId"])
        w.verify_uuid(error.exception.message_id)

    def test_positive_retention_fails_before_acceptance(self):
        peer = self.peer([Skill(GENERAL, "Store", lambda *_: {}, retention_s=1)])
        with self.assertRaises(NoMatch):
            lookup([peer], items(2), approve=lambda _: True, allow_loopback=True)
        self.assertEqual(self.sent, [(peer.origin, Policy().propose(GENERAL))])
