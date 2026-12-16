import secrets
from unittest import TestCase

from acp_continuity import (
    OutcomeUnknown,
    Peer,
    Policy,
    ProtocolError,
    Provider,
    Router,
    Skill,
    current_call,
    serve,
)
from acp_continuity.answer import answer_skill, ask


class Answer(TestCase):
    def test_native_question(self):
        calls = []

        def handle(question, ctx):
            calls.append((question, ctx))
            return {
                "text": "Cedar Park",
                "sources": [{"title": "Fixture", "url": "https://provider.example/1"}],
            }

        secret = secrets.token_urlsafe(32)
        peer = Provider(
            "answer",
            [answer_skill(handle, required_context=("regionHint",))],
            {secret: "one"},
        )
        with serve(peer) as origin:
            home = Router([Peer(origin, secret)], allow_loopback=True)
            result = ask(
                home,
                "Walk?",
                memory={"regionHint": "Old Town", "private": "secret"},
                policy=Policy(allowed_context=("regionHint",)),
            )
            self.assertEqual(result.output["text"], "Cedar Park")
            self.assertEqual(calls, [("Walk?", {"regionHint": "Old Town"})])
            for question in ("", "x" * 4001):
                with self.assertRaises(ProtocolError):
                    ask(home, question)
            with self.assertRaises(ProtocolError):
                ask(home, "Hello", policy=Policy(allowed_context=("private",)))

    def test_invalid_remote_contract_preserves_acceptance_ids(self):
        # A third party can return a well-formed envelope with the wrong skill output.
        calls = []

        def wrong_output(data, context):
            calls.append(current_call())
            return {"text": "No sources field"}

        token = secrets.token_urlsafe(32)
        skill = Skill("acp.continuity.answer.v1", "External", wrong_output)
        with serve(Provider("External", [skill], {token: "test"})) as origin:
            with self.assertRaises(OutcomeUnknown) as caught:
                ask(Router([Peer(origin, token)], allow_loopback=True), "Walk?")
        self.assertEqual(len(calls), 1)
        self.assertEqual(caught.exception.provider, origin)
        self.assertEqual(caught.exception.offer_id, calls[0].offer_id)
        self.assertEqual(caught.exception.message_id, calls[0].message_id)

    def test_reject_extra_output_actions(self):
        secret = secrets.token_urlsafe(32)
        skill = answer_skill(
            lambda q, c: {"text": "hello", "sources": [], "next": "send email"}
        )
        with serve(Provider("fixture", [skill], {secret: "one"})) as origin:
            with self.assertRaises(OutcomeUnknown):
                ask(Router([Peer(origin, secret)], allow_loopback=True), "hello")
