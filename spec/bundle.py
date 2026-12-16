"""Build a reproducible, implementation-free offline packet for wire 0.1."""

from __future__ import annotations

import argparse
import hashlib
import re
import zipfile
from pathlib import Path

SPEC = Path(__file__).resolve().parent
EXAMPLES = ("card", "propose", "offer", "accept", "result", "decline", "error")


def excerpt(source, start, end):
    text = (SPEC / source).read_text(encoding="utf-8")
    first = text.index(start)
    return text[first : text.index(end, first)].rstrip() + "\n"


def packet():
    # Positive list only. No directory walks, negative test cases, SDKs or drivers.
    names = [
        "profile.schema.json",
        "openapi.json",
        "contracts/answer.schema.json",
        "contracts/fixtures.md",
        *(f"fixtures/{name}.json" for name in EXAMPLES),
    ]
    files = {name: (SPEC / name).read_bytes() for name in names}
    files["LICENSE"] = (SPEC.parent / "LICENSE").read_bytes()
    protocol = (SPEC / "PROTOCOL.md").read_text(encoding="utf-8")
    # Keep wire text intact. Remove links to auxiliary materials outside the packet.
    files["PROTOCOL.md"] = re.sub(
        r"\[([^\]]+)\]\((?:\.\./[^)]+|README\.md)\)", r"\1", protocol
    ).encode()
    files["contracts/answer.md"] = (
        "# acp.continuity.answer.v1\n\n"
        + excerpt("../docs/CONTRACTS.md", "| Component |", "Use a pool")
    ).encode()
    files["contracts/stdio.md"] = (
        "# Local home test adapter\n\n"
        + excerpt("home/README.md", "For each process", "## Scope")
    ).encode()
    files["START.md"] = b"""# ACP Continuity 0.1 draft

Read PROTOCOL.md for state, profile.schema.json for shapes and openapi.json for HTTP.
The seven example bodies use a fixed clock of 1700000000. Generate fresh IDs and
expiries on the network. Resolve schema references locally.

Choose the home, provider or both. contracts/fixtures.md defines the test skills,
contracts/stdio.md defines local home I/O and contracts/answer.md describes
the optional question contract. Use synthetic data on explicit loopback origins.
Keep tokens and private inputs out of logs. Auxiliary links outside this packet
are omitted from the protocol. All required ACP definitions are included.

For a specification-only trial, record what you used and what you had to infer.
Freeze your code and its digest before opening any conformance test or SDK.
Report first results, changes and retests separately.
"""
    for name, body in files.items():
        if name.endswith(".md"):
            for target in re.findall(r"\]\(([^)]+)\)", body.decode()):
                if not target.startswith(("https://", "#")):
                    ref = (Path(name).parent / target.split("#")[0]).as_posix()
                    if ref not in files:
                        raise ValueError(
                            f"unresolved packet reference in {name}: {ref}"
                        )
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(body).hexdigest()}  {name}\n"
        for name, body in sorted(files.items())
    ).encode()
    return files


def build(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in sorted(packet().items()):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    path.with_suffix(".zip.sha256").write_bytes(f"{digest}  {path.name}\n".encode())
    print(digest, path.name)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "output", type=Path, nargs="?", default=SPEC.parent / "build/acp-spec-0.1.zip"
    )
    build(cli.parse_args().output)
