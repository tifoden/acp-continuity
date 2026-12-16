"""Validate the public proposal register using only Python's standard library."""

import json
import re
from datetime import UTC, date, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
DAYS = 14
BASE = r"https://github\.com/tifoden/acp-continuity/"
TRANSITIONS = {
    "Draft": {"Review", "Withdrawn"},
    "Review": {"Draft", "Accepted", "Rejected", "Withdrawn"},
    "Accepted": {"Draft", "Superseded"},
    "Rejected": {"Draft"},
    "Withdrawn": {"Draft"},
    "Superseded": set(),
}
SECTIONS = (
    "Workflow",
    "Proposed behavior",
    "Interoperability evidence",
    "Disclosure, consent and cost",
    "Compatibility and migration",
    "Alternatives",
    "Open questions",
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def words(s):
    return isinstance(s, str) and bool(s.strip()) and s == s.strip()


def day(s):
    value = date.fromisoformat(s)
    require(s == value.isoformat(), "use YYYY-MM-DD")
    return value


def url(value, discussion=False):
    kind = "discussions" if discussion else "(?:discussions|pull|issues)"
    return isinstance(value, str) and re.fullmatch(
        BASE + kind + r"/[1-9][0-9]*(?:#[a-zA-Z0-9_-]+)?", value
    )


def keys(obj, names):
    require(isinstance(obj, dict) and set(obj) == set(names.split()), "invalid fields")


def unique(pairs):
    result = dict(pairs)
    require(len(pairs) == len(result), "duplicate JSON member")
    return result


def check_entry(item, today):
    keys(
        item,
        "id title kind status authors discussion history reviews objections appeals",
    )
    require(re.fullmatch("[0-9]{4}", item["id"]) and item["id"] != "0000", "bad ID")
    require(words(item["title"]), "missing title")
    require(
        item["kind"] in {"editorial", "integration", "contract", "wire"}, "invalid kind"
    )
    for group in ("authors", "history", "reviews", "objections", "appeals"):
        require(isinstance(item[group], list), "expected list")
    require(item["authors"] and all(map(words, item["authors"])), "missing authors")
    authors = {name.casefold() for name in item["authors"]}
    require(
        item["discussion"] is None or url(item["discussion"], True),
        "invalid discussion",
    )
    previous, last = None, date.min
    openings = {}
    for event in item["history"]:
        keys(event, "date status reason record")
        state, when = event["status"], day(event["date"])
        require(
            last <= when <= today and words(event["reason"]),
            "invalid history date or rationale",
        )
        if previous is None:
            require(state == "Draft" and event["record"] is None, "must start in Draft")
        else:
            require(state in TRANSITIONS[previous], "invalid transition")
            require(url(event["record"]), "missing public decision record")
        if state == "Review":
            require(
                item["discussion"] and when not in openings,
                "review needs a discussion and fresh date",
            )
            openings[when] = today
        if previous == "Review":
            openings[last] = when
        if state in {"Accepted", "Rejected"}:
            require((when - last).days >= DAYS, "review window incomplete")
            if state == "Accepted":
                check_acceptance(item, authors, last, when)
        previous, last = state, when
    require(
        previous is not None and previous == item["status"], "history/status mismatch"
    )
    seen = set()
    for review in item["reviews"]:
        keys(review, "round date reviewer organization role conflict decision record")
        start = day(review["round"])
        require(
            start in openings and start <= day(review["date"]) <= openings[start],
            "invalid review date",
        )
        require(
            all(words(review[k]) for k in ("reviewer", "organization", "conflict")),
            "missing review details",
        )
        require(
            review["role"] in {"home", "provider"}
            and review["decision"] in {"approve", "object", "abstain"},
            "bad review",
        )
        require(url(review["record"]), "missing review record")
        if review["decision"] == "object":
            require(
                any(
                    objection["record"] == review["record"]
                    and day(objection["date"]) == day(review["date"])
                    for objection in item["objections"]
                ),
                "missing objection",
            )
        pair = (start, review["reviewer"].casefold())
        require(pair not in seen, "duplicate reviewer in one round")
        seen.add(pair)
    for item_type in ("objections", "appeals"):
        for issue in item[item_type]:
            keys(issue, "date issue record resolved resolution")
            filed = day(issue["date"])
            require(
                filed <= today and words(issue["issue"]) and url(issue["record"]),
                "missing issue record",
            )
            if issue["resolved"] is None:
                require(issue["resolution"] is None, "open issue with resolution")
            else:
                require(
                    filed <= day(issue["resolved"]) <= today
                    and url(issue["resolution"]),
                    "missing resolution",
                )


def check_acceptance(item, authors, start, finish):
    def in_scope(r):
        return (
            day(r["round"]) == start
            and start <= day(r["date"]) <= finish
            and r["decision"] == "approve"
            and r["conflict"] == "none"
            and r["reviewer"].casefold() not in authors
        )

    for issue in item["objections"] + item["appeals"]:
        if day(issue["date"]) <= finish:
            require(
                issue["resolved"] and day(issue["resolved"]) <= finish,
                "unresolved concern",
            )
    if item["kind"] not in {"wire", "contract"}:
        return
    approvals = [r for r in item["reviews"] if in_scope(r)]
    require(
        any(
            a["role"] != b["role"]
            and a["organization"].casefold() != b["organization"].casefold()
            and a["reviewer"].casefold() != b["reviewer"].casefold()
            and a["record"] != b["record"]
            for a in approvals
            for b in approvals
        ),
        "two independent role approvals required",
    )


def validate(register, root=HERE):
    keys(register, "format reviewDays proposals")
    require(
        type(register["format"]) is int
        and register["format"] == 1
        and register["reviewDays"] == DAYS,
        "bad register metadata",
    )
    entries = register["proposals"]
    require(isinstance(entries, list) and entries, "empty register")
    today = datetime.now(UTC).date()
    ids = []
    for item in entries:
        check_entry(item, today)
        ids.append(item["id"])
        if root is not None:
            text = (root / (item["id"] + ".md")).read_text(encoding="utf-8")
            require(
                text.startswith("# " + item["id"] + " · " + item["title"] + "\n"),
                "title differs from index",
            )
            require(
                "**Status** " + item["status"] + "\n" in text,
                "status differs from index",
            )
            require(
                re.findall(r"^## (.+)$", text, re.MULTILINE) == list(SECTIONS),
                "unexpected proposal sections",
            )
            for heading in SECTIONS:
                section = (
                    text.partition("## " + heading + "\n")[2]
                    .split("\n## ", 1)[0]
                    .strip()
                )
                require(
                    section and "[replace]" not in section,
                    "incomplete section " + heading,
                )
    require(ids == sorted(set(ids)), "unordered or duplicate IDs")
    if root is not None:
        require(
            set(ids) == {p.stem for p in root.glob("[0-9]*.md")}, "untracked proposal"
        )


if __name__ == "__main__":
    try:
        register = json.loads(
            (HERE / "index.json").read_text(), object_pairs_hook=unique
        )
        validate(register)
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise SystemExit(f"Invalid proposal register ({exc})") from None
    print(f"PASS  {len(register['proposals'])} proposal(s) • {DAYS}-day review window")
