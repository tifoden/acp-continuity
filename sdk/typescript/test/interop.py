"""Real local HTTP exchange between a Node client and the Python reference SDK."""
import os
from pathlib import Path
import secrets
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src"))

from acp_continuity import Provider, Skill, serve

calls = []


def handler(data, context):
    calls.append((data, context))
    return {"value": data["query"], "area": context["district"]}


def main():
    skill = Skill(id="org.example.district.lookup.v1", description="Lookup by district",
                  handler=handler, locales=("en-US",), required_context=("district",))
    token = secrets.token_urlsafe(32)
    with serve(Provider("Example", [skill], {token: "customer"})) as origin:
        env = dict(os.environ, ACP_ORIGIN=origin, ACP_TOKEN=token)
        subprocess.run(["node", str(Path(__file__).with_name("interop.mjs"))],
                       env=env, check=True, timeout=20)
    assert calls == [({"query": "quiet café"}, {"district": "Riverside"})]
    print("TypeScript → Python passed. Only the selected question and district crossed.")


if __name__ == "__main__":
    main()
