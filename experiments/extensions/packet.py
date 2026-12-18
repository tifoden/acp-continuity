"""A reproducible packet with no implementation code."""

import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo

root = Path(__file__).resolve().parents[2]
target = Path(sys.argv[1])
with ZipFile(target, "w") as z:
    for name in ("README.md", "schema.json", "vectors.json", "LICENSE"):
        path = root / name if name == "LICENSE" else root / "spec/extensions" / name
        z.writestr(ZipInfo(name), path.read_bytes())
Path(str(target) + ".sha256").write_text(
    hashlib.sha256(target.read_bytes()).hexdigest() + "  " + target.name + "\n"
)
