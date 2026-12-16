"""Decision records below are synthetic and exercise the offline validator."""

import json
import unittest
from copy import deepcopy

from check import HERE, unique, validate

URL = "https://github.com/tifoden/acp-continuity/discussions/123"
OPEN = "2025-03-01"
END = "2025-03-15"


def event(status, when, ref):
    return {
        "date": when,
        "status": status,
        "reason": "Synthetic test",
        "record": URL + "#" + ref if ref else None,
    }


def review(name, role):
    return {
        "round": OPEN,
        "date": "2025-03-08",
        "reviewer": name,
        "organization": "Org " + name,
        "role": role,
        "conflict": "none",
        "decision": "approve",
        "record": URL + "#" + name,
    }


class RegisterTests(unittest.TestCase):
    def setUp(self):
        self.item = {
            "id": "0001",
            "title": "Example",
            "kind": "wire",
            "status": "Accepted",
            "authors": ["author"],
            "discussion": URL,
            "history": [
                event("Draft", OPEN, None),
                event("Review", OPEN, "open"),
                event("Accepted", END, "close"),
            ],
            "reviews": [review("alice", "home"), review("bob", "provider")],
            "objections": [],
            "appeals": [],
        }
        self.data = {"format": 1, "reviewDays": 14, "proposals": [self.item]}

    def invalid(self):
        with self.assertRaises(ValueError):
            validate(self.data, None)

    def test_tracked_records(self):
        validate(
            json.loads((HERE / "index.json").read_text(), object_pairs_hook=unique)
        )

    def test_minimum_review(self):
        validate(self.data, None)
        self.item["history"][-1]["date"] = "2025-03-14"
        self.invalid()

    def test_independence(self):
        for key, value in [
            ("organization", "ORG ALICE"),
            ("role", "home"),
            ("reviewer", "ALICE"),
            ("reviewer", "Author"),
            ("conflict", "sponsor"),
            ("decision", "abstain"),
            ("record", URL + "#alice"),
            ("record", None),
            ("date", "2025-03-16"),
        ]:
            with self.subTest(key=key, value=value):
                self.item["reviews"][1] = review("bob", "provider") | {key: value}
                self.invalid()

    def test_decision_record_and_discussion(self):
        self.item["history"][-1]["record"] = None
        self.invalid()
        self.item["history"][-1]["record"] = URL
        self.item["discussion"] = "https://github.com/other/project/discussions/1"
        self.invalid()

    def test_contract_and_editorial(self):
        self.item.update(kind="contract", reviews=[])
        self.invalid()
        self.item.update(kind="editorial")
        validate(self.data, None)

    def test_transition(self):
        self.item["history"].pop(1)
        self.invalid()

    def test_objection(self):
        objection = review("charlie", "provider") | {"decision": "object"}
        self.item["reviews"].append(objection)
        self.invalid()
        issue = {
            "date": objection["date"],
            "issue": "Compatibility",
            "record": objection["record"],
            "resolved": None,
            "resolution": None,
        }
        self.item["objections"].append(issue)
        self.invalid()
        issue.update(resolved="2025-03-16", resolution=URL + "#disposition")
        self.invalid()
        issue["resolved"] = END
        validate(self.data, None)

    def test_appeal_and_reopening(self):
        issue = {
            "date": "2025-03-16",
            "issue": "Evidence",
            "record": URL + "#appeal",
            "resolved": None,
            "resolution": None,
        }
        self.item["appeals"].append(issue)
        validate(self.data, None)
        self.item["history"].extend(
            [
                event("Draft", "2025-03-17", "reopen"),
                event("Review", "2025-03-18", "round2"),
                event("Accepted", "2025-04-01", "decision"),
            ]
        )
        self.invalid()
        self.item["reviews"].extend(
            [
                r
                | {
                    "round": "2025-03-18",
                    "date": "2025-03-20",
                    "record": r["record"] + "2",
                }
                for r in self.item["reviews"]
            ]
        )
        self.invalid()
        issue.update(resolved="2025-03-17", resolution=URL + "#reopen")
        validate(self.data, None)

    def test_duplicate_and_future(self):
        with self.assertRaises(ValueError):
            json.loads('{"a":1,"a":2}', object_pairs_hook=unique)
        self.data["proposals"].append(deepcopy(self.item))
        self.invalid()
        self.data["proposals"].pop()
        self.item["history"][-1]["date"] = "9999-12-31"
        self.invalid()


if __name__ == "__main__":
    unittest.main()
