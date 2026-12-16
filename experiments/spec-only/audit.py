"""Verify the material given to each implementer using local Git objects. No network."""

from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = "bcf7481ee2fa5273f513e8d967d8c919357d64ca"
FREEZE = "d2dda0d3eaac8af9c06b3cd60c4716b96aba4e36"
REPEAT = "21551dc87870bf56e8ab5cb1aeb1c606240c5015"


def original(revision, path):
    return subprocess.check_output(["git", "show", f"{revision}:{path}"], cwd=ROOT)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def manifest(path):
    return {
        name: checksum
        for checksum, name in (
            line.split("  ", 1) for line in (HERE / path).read_text().splitlines()
        )
    }


def verify(items, read):
    for name, expected in items.items():
        if digest(read(name)) != expected:
            raise SystemExit(f"Hash mismatch for {name}")
    return len(items)


def initial_input(name):
    sections = {
        "lookup-contract.md": (
            "spec/README.md",
            "| Setting |",
            "Supply `ACP_TEST_TOKEN`",
        ),
        "stdio-contract.md": ("spec/home/README.md", "For each process", "## Scope"),
        "answer-contract.md": ("docs/CONTRACTS.md", "| Component |", "Use a pool"),
    }
    if name in sections:
        source, start, end = sections[name]
        text = original(BASE, source).decode()
        first = text.index(start)
        return (text[first : text.index(end, first)].strip() + "\n").encode()
    return original(BASE, "spec/" + name)


def main():
    print("First input files:", verify(manifest("inputs.sha256"), initial_input))
    frozen = manifest("frozen.sha256")
    if frozen != json.loads((HERE / "first.json").read_text())["sources"]:
        raise SystemExit("First report differs from the freeze manifest")
    print(
        "First source files:",
        verify(frozen, lambda n: original(FREEZE, "experiments/spec-only/" + n)),
    )
    print(
        "Second home:",
        verify(
            manifest("repeat/SHA256SUMS"),
            lambda n: original(REPEAT, "experiments/spec-only/repeat/" + n),
        ),
    )
    retest = json.loads((ROOT / "spec/evidence/spec-only.json").read_text())
    print(
        "Retest source files:",
        verify(retest["sources"], lambda n: (HERE / n).read_bytes()),
    )
    print(
        "Retest source changes from first freeze:",
        sorted(
            n for n, expected in frozen.items() if retest["sources"].get(n) != expected
        ),
    )


if __name__ == "__main__":
    main()
