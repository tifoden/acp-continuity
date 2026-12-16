"""Run from a fresh directory containing the installed npm package, using the PyPI wheel."""

from importlib.metadata import version
import os
import secrets
import subprocess

from acp_continuity import Provider, Skill, serve


CLIENT = """
import { Router } from "acp-continuity-client";
import assert from "node:assert/strict";

const { ACP_ORIGIN: origin, ACP_TOKEN: token, ACP_SKILL: id } = process.env;
const router = new Router([{origin, token}], {allowLoopback: true});
assert.deepEqual(await router.discover(), [{provider: origin, skills: [id]}]);
const input = {query: "quiet café"};
const memory = {district: "Riverside", privateNote: "home only"};
const policy = {locale: "en-US", allowedContext: ["district"]};
await assert.rejects(router.delegate(id, input, {memory, policy: {locale: "en-US"}}),
  {code: "no-route"});
const reply = await router.delegate(id, input, {memory, policy});
assert.equal(reply.provider, origin);
assert.deepEqual(reply.output, {value: input.query, area: memory.district});
"""


def main():
    received = []

    def handle(data, context):
        received.append((data, context))
        return {"value": data["query"], "area": context["district"]}

    skill_id = "org.example.district.lookup.v1"
    skill = Skill(skill_id, "Demo lookup", handle,
                  locales=("en-US",), required_context=("district",))
    token = secrets.token_urlsafe(32)
    with serve(Provider("Demo", [skill], {token: "reader"})) as origin:
        env = dict(os.environ, ACP_ORIGIN=origin, ACP_TOKEN=token, ACP_SKILL=skill_id)
        subprocess.run(["node", "--input-type=module", "-e", CLIENT],
                       env=env, check=True, timeout=20)

    if received != [({"query": "quiet café"}, {"district": "Riverside"})]:
        raise RuntimeError("Expected one execution with only the permitted context.")
    print("PASS  npm → PyPI", version("acp-continuity"), "· one lookup · district only")


if __name__ == "__main__":
    main()
