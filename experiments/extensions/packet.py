"""A reproducible packet with no implementation code."""

import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo

root = Path(__file__).resolve().parents[2]
target = Path(sys.argv[1])
with ZipFile(target, "w") as z:
    for name in ("README.md", "schema.json", "vectors.json", "bindings.md", "return.md", "LICENSE"):
        path = root / name if name == "LICENSE" else root / "spec/extensions" / name
        z.writestr(ZipInfo(name), path.read_bytes())
Path(str(target) + ".sha256").write_text(
    hashlib.sha256(target.read_bytes()).hexdigest() + "  " + target.name + "\n"
)

# Separate reproducible test packet. No local configuration or dependency trees.
kit = target.with_name("acp-interop-v1.zip")
with ZipFile(kit, "w") as z:
    for name in (
        "README.md",
        "home.mjs",
        "peer.py",
        "probe.mjs",
        "interop.mjs",
        "verify.py",
        "requirements.txt",
        "package.json",
        "package-lock.json",
    ):
        rel = "experiments/extensions/" + name
        z.writestr(ZipInfo(rel), (root / rel).read_bytes())
    for name in ("schema.json", "vectors.json", "README.md", "bindings.md", "return.md"):
        rel = "spec/extensions/" + name
        z.writestr(ZipInfo(rel), (root / rel).read_bytes())
    z.writestr(ZipInfo("LICENSE"), (root / "LICENSE").read_bytes())
    z.writestr(
        ZipInfo("START.md"),
        b"""# Verify a signed implementation

Use Node 24, npm and uv. Run from the extracted directory.

```sh
cd experiments/extensions
npm ci --ignore-scripts
uv run --no-project --python 3.13 --with-requirements requirements.txt python -B verify.py
uv run --no-project --python 3.13 --with-requirements requirements.txt node interop.mjs
```

To check your own server, follow the provider probe section of experiments/extensions/README.md.
""",
    )
Path(str(kit) + ".sha256").write_text(
    hashlib.sha256(kit.read_bytes()).hexdigest() + "  " + kit.name + "\n"
)
