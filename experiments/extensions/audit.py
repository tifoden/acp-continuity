"""Verify the TypeScript home's journal using public keys alone."""
import json
import sys

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from acp_continuity.signed import verify_execution

data = json.load(sys.stdin)
for key in ("home_key", "issuer_key"):
    data[key] = Ed25519PublicKey.from_public_bytes(bytes.fromhex(data[key]))
assert verify_execution(**data) == {"text": "access"}
for change in ({"grant_id": "different"}, {"issuer": "other"}, {"skill": "other"}):
    try:
        verify_execution(**{**data, **change})
    except ValueError:
        continue
    raise AssertionError("Accepted a different binding")
data["receipt"]["body"]["output"]["text"] = "replaced"
try:
    verify_execution(**data)
except InvalidSignature:
    pass
else:
    raise AssertionError("Accepted a modified result")
