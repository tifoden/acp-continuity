"""Prove interoperability between independently built clients and two providers using disposable processes on loopback."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import selectors
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "src"))
from acp_continuity import Provider, Skill, serve

SKILL = "org.example.lookup.v1"
PYTHON = [sys.executable, "-B"]
LANGUAGES = ("python", "typescript")


@contextmanager
def launch(language, env):
    if language == "python":
        p = Provider(
            "Fixture",
            [Skill(SKILL, "Test lookup", lambda data, ctx: {"value": data["query"]})],
            {env["ACP_TEST_TOKEN"]: "alice", env["ACP_TEST_OTHER_TOKEN"]: "bob"},
        )
        with serve(p) as origin:
            yield origin
        return
    with subprocess.Popen(
        ["node", str(ROOT / "sdk/typescript/test/provider.mjs")],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as proc:
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(proc.stdout, selectors.EVENT_READ)
                if not selector.select(timeout=8):
                    raise TimeoutError("TypeScript provider failed to start")
            origin = proc.stdout.readline().strip()
            if not origin.startswith("http://127.0.0.1:"):
                raise RuntimeError(
                    "Expected Node loopback provider. Run npm ci and npm run build in sdk/typescript."
                )
            yield origin
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


DRIVERS = {
    "python": PYTHON + [str(HERE / "home/python_driver.py")],
    "typescript": ["node", str(HERE / "home/typescript_driver.mjs")],
    "go": [str(ROOT / "build/go-driver")],
    "rust": [str(Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "sdk/rust/target")) / "debug/home-driver")],
    "java": ["java", "-cp", os.pathsep.join(str(ROOT / "sdk/java/build" / d) for d in ("classes", "tests")), "dev.acpcontinuity.HomeDriver"],
    "swift": [str(ROOT / "sdk/swift/.build/debug/acp-home-driver")],
}


def client(language, origin, token, locale):
    cmd = DRIVERS[language]
    question = "Cedar Park · 🌳 · Cafe\u0301 " + secrets.token_hex(8)
    task = {
        "version": "0.1",
        "peers": [
            {"origin": origin, "token": token, "skills": [SKILL], "contextKeys": []}
        ],
        "policy": {
            "locale": locale,
            "effect": "read",
            "maxPriceMicros": 0,
            "maxRetentionSeconds": 0,
            "maxEtaMs": 30000,
            "allowedContext": [],
        },
        "skill": SKILL,
        "input": {"query": question},
        "memory": {"private": "never disclosed"},
        "approval": "omit",
    }
    out = subprocess.run(
        cmd,
        input=json.dumps(task),
        capture_output=True,
        text=True,
        timeout=15,
        check=True,
    )
    result = json.loads(out.stdout)
    if locale == "en":
        if (
            result["status"] != "ok"
            or result["provider"] != origin
            or result["output"] != {"value": question}
            or result["reviews"]
        ):
            raise RuntimeError("Incorrect delegation result")
    elif result != {"status": "no-route", "reviews": []}:
        raise RuntimeError("Unexpected locale acceptance")


def matrix(homes=LANGUAGES):
    rows = []
    for provider in LANGUAGES:
        env = dict(
            os.environ,
            ACP_TEST_TOKEN=secrets.token_urlsafe(32),
            ACP_TEST_OTHER_TOKEN=secrets.token_urlsafe(32),
        )
        with launch(provider, env) as origin:
            subprocess.run(
                PYTHON
                + [
                    str(HERE / "conformance.py"),
                    "--allow-loopback",
                    "--origin",
                    origin,
                ],
                env=env,
                check=True,
                timeout=30,
                stdout=subprocess.DEVNULL,
            )
            for home in homes:
                for locale in ("en-US", "en"):
                    client(home, origin, env["ACP_TEST_TOKEN"], locale)
                rows.append(
                    {
                        "home": home,
                        "provider": provider,
                        "lookup": "pass",
                        "localeRefusal": "pass",
                    }
                )
    return {
        "suite": "acp-continuity-matrix",
        "wire": "0.1",
        "skill": SKILL,
        "transport": "loopback HTTP",
        "providerProbeWithTwoAccounts": list(LANGUAGES),
        "cases": rows,
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--json", action="store_true")
    cli.add_argument("--homes", nargs="+", choices=list(DRIVERS), default=LANGUAGES)
    args = cli.parse_args()
    report = matrix(args.homes)
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for row in report["cases"]:
            print(
                f"PASS  {row['home']} home → {row['provider']} provider • lookup and locale refusal"
            )
