"""Optional independent validation for engine.mjs. No trace files are created."""
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

schema = Path(__file__).resolve().parents[2] / "spec" / "profile.schema.json"
definitions = json.loads(schema.read_text(encoding="utf-8"))["$defs"]
validators = {
    direction: Draft202012Validator({"$defs": definitions, "$ref": "#/$defs/" + name})
    for direction, name in (("out", "Request"), ("in", "Reply"))
}
messages = json.load(sys.stdin)
for index, message in enumerate(messages, start=1):
    issue = next(validators[message["direction"]].iter_errors(message["body"]), None)
    if issue is not None:
        sys.exit(f"Envelope {index} failed {issue.validator} at {issue.json_path}")
print(f"PASS  {len(messages)} envelopes conform to the ACP Continuity schema")
