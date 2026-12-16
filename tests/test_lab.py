from unittest import TestCase

from examples.lab.server import simulate


class Lab(TestCase):
    def test_customer_choices(self):
        for share, paid, selected in (
            (True, False, "Local Guide"),
            (True, True, "Fast Find"),
            (False, True, None),
            (False, False, None),
        ):
            result = simulate(
                {"share": share, "paid": paid, "query": "café", "district": "Riverside"}
            )
            self.assertEqual(result["selected"], selected)
            deliveries = [c["sent"] for c in result["candidates"] if c["sent"]]
            self.assertEqual(
                deliveries,
                [{"input": {"query": "café"}, "context": {"district": "Riverside"}}]
                if share
                else [],
            )
            self.assertNotIn("café", str(result["proposal"]))
            self.assertNotIn("Riverside", str(result["proposal"]))
